const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const url = '/Majordome/AppraisalQuota';
const liveUrl = '/Majordome/AppraisalQuotaRefresh';
const reportedLabel = 'Refresh last reported balance';
const liveDisclosure = 'Check live balance. Uses 1 MarketCheck call. Data fees may apply.';
let now = Date.parse('2026-12-04T12:00:00Z');
class TestDate extends Date {
    static now() { return now; }
}

function mockClassList(classes) {
    return {
        toggle(name, enabled) {
            if (enabled) classes.add(name);
            else classes.delete(name);
        }
    };
}

function quotaCard(canCheckLive = false) {
    const badgeClasses = new Set();
    const panelClasses = new Set(canCheckLive ? ['d-flex'] : []);
    const badge = { hidden: false, classList: mockClassList(badgeClasses) };
    const value = { textContent: '', hidden: true };
    const detail = { textContent: '', hidden: true };
    const error = { textContent: '', hidden: true };
    const feedback = { textContent: '', hidden: true };
    const icon = { hidden: false };
    const spinner = { hidden: true };
    const buttonElements = {
        '[data-appraisal-quota-refresh-icon]': icon,
        '[data-appraisal-quota-spinner]': spinner
    };
    const button = canCheckLive ? {
        disabled: false,
        attributes: { title: reportedLabel, 'aria-label': reportedLabel },
        addEventListener(name, handler) { assert.equal(name, 'click'); this.click = handler; },
        querySelector: selector => buttonElements[selector],
        setAttribute(name, value) { this.attributes[name] = value; },
        getAttribute(name) { return this.attributes[name]; }
    } : null;
    const elements = {
        '[data-appraisal-quota-badge]': badge,
        '[data-appraisal-quota-value]': value,
        '[data-appraisal-quota-detail]': detail,
        '[data-appraisal-quota-feedback]': feedback,
        '[data-appraisal-live-quota-check]': button,
        '[data-appraisal-live-quota-error]': error
    };
    const panel = {
        hidden: !canCheckLive,
        classList: mockClassList(panelClasses),
        dataset: { appraisalQuotaUrl: url, appraisalLiveQuotaUrl: canCheckLive ? liveUrl : undefined },
        querySelector: selector => elements[selector]
    };
    return {
        container: { querySelector: selector => selector === '[data-appraisal-quota-url]' ? panel : null },
        value,
        detail,
        error,
        feedback,
        button,
        icon,
        spinner,
        badge,
        badgeClasses,
        panel,
        panelClasses
    };
}

function assertCheckPending(card, pending) {
    assert.equal(card.button.disabled, pending);
    assert.equal(card.icon.hidden, pending);
    assert.equal(card.spinner.hidden, !pending);
}

function assertQuotaBadge(card, value, tone) {
    assert.equal(card.panel.hidden, false);
    assert.ok(card.panelClasses.has('d-flex'));
    assert.equal(card.value.hidden, false);
    assert.equal(card.detail.hidden, false);
    assert.equal(card.value.textContent, value);
    assert.deepEqual([...card.badgeClasses], [`text-bg-${tone}`]);
}

function assertUnavailableQuotaBadge(card) {
    assert.equal(card.value.hidden, true);
    assert.equal(card.detail.hidden, true);
    assert.equal(card.badgeClasses.size, 0, 'An unavailable count clears its previous badge tone');
}

function assertHiddenQuota(card) {
    assertUnavailableQuotaBadge(card);
    assert.equal(card.panel.hidden, true);
    assert.ok(!card.panelClasses.has('d-flex'));
}

function assertEmptyQuota(card) {
    assertHiddenQuota(card);
    assert.equal(card.value.textContent, '');
    assert.equal(card.detail.textContent, '');
}

function setupQuota(tokenInput = null) {
    const requests = [];
    const jQuery = {
        ajax(options) {
            return new Promise((resolve, reject) => { requests.push({ options, resolve, reject }); });
        }
    };
    const window = {};
    const document = {
        querySelector(selector) {
            assert.equal(selector, '[data-appraisal-research-form] input[name="__RequestVerificationToken"]');
            return tokenInput;
        }
    };
    const script = fs.readFileSync(path.join(__dirname, '../Scripts/majordome-appraisal-quota.js'), 'utf8');
    vm.runInNewContext(script, { jQuery, window, document, Date: TestDate });
    return { requests, refresh: window.majordomeAppraisalQuota.refresh };
}

async function checkQuota() {
    const { requests, refresh } = setupQuota();
    const inventory = quotaCard();
    const history = quotaCard();
    const batch = quotaCard();
    const cards = [inventory, history, batch];
    cards.forEach(assertEmptyQuota);

    const first = refresh(inventory.container);
    assert.equal(refresh(history.container), first, 'Panels share the in-flight GET');
    const forced = refresh(history.container, true);
    assert.equal(refresh(inventory.container, true), forced, 'Forced refreshes queue one follow-up GET');
    assert.equal(requests.length, 1);
    const { options } = requests[0];
    assert.equal(options.url, url);
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, false);
    assert.equal(options.data, undefined, 'Quota lookup sends no stock or appraisal inputs');
    cards.forEach(assertEmptyQuota);

    requests[0].resolve({
        Status: 'ok',
        Quota: { Remaining: 1234, ObservedAt: '2026-12-04T11:58:00Z', ResetAt: '2026-12-05T12:00:00Z' }
    });
    await first;
    for (const card of [inventory, history]) {
        assertQuotaBadge(card, '1,234', 'success');
        assert.match(card.detail.textContent, /^Last reported .+ \| Resets /);
    }
    assert.equal(requests.length, 2, 'The forced read starts after the previous read settles');

    requests[1].resolve({ Status: 'ok', Quota: { Remaining: 0 } });
    await forced;
    await refresh(batch.container);
    assert.equal(requests.length, 2, 'A recently read snapshot is reused');
    for (const card of cards) {
        assertQuotaBadge(card, '0', 'danger');
    }

    const boundaries = [[9, 'danger'], [10, 'warning'], [100, 'warning'], [101, 'success']];
    for (const [remaining, tone] of boundaries) {
        const read = refresh(inventory.container, true);
        requests.at(-1).resolve({ Status: 'ok', Quota: { Remaining: remaining } });
        await read;
        for (const card of cards) {
            assertQuotaBadge(card, String(remaining), tone);
        }
    }

    now += 6000;
    const expired = refresh(batch.container);
    requests.at(-1).resolve({ Status: 'ok', Quota: { Remaining: 999, ResetAt: '2026-12-04T12:00:00Z' } });
    await expired;
    cards.forEach(assertHiddenQuota);

    async function restoreValidQuota() {
        const read = refresh(inventory.container, true);
        requests.at(-1).resolve({ Status: 'ok', Quota: { Remaining: 101 } });
        await read;
        cards.forEach(card => assertQuotaBadge(card, '101', 'success'));
    }

    await restoreValidQuota();
    const missing = refresh(inventory.container, true);
    requests.at(-1).resolve({ Status: 'ok', Quota: { Remaining: null } });
    await missing;
    cards.forEach(assertHiddenQuota);

    await restoreValidQuota();
    const error = refresh(history.container, true);
    requests.at(-1).reject(new Error('network failure'));
    await error;
    cards.forEach(assertHiddenQuota);
    assert.equal(requests.length, 7 + boundaries.length);
    assert.ok(requests.every(request => request.options.method === 'GET' && request.options.url === url),
        'Automatic and forced reads stay on the passive GET endpoint');
}

async function checkReportedQuotaFeedback() {
    const { requests, refresh } = setupQuota({ value: 'appraisal-form-token' });
    const card = quotaCard(true);
    const previous = { Status: 'ok', Quota: { Remaining: 42, ObservedAt: '2026-12-04T11:58:00Z' } };
    const initial = refresh(card.container);
    requests[0].resolve(previous);
    await initial;
    assert.equal(card.feedback.hidden, true, 'An automatic read does not show manual feedback');

    const unchanged = card.button.click();
    assert.equal(card.button.click(), unchanged, 'Repeated clicks share one pending cached read');
    assertCheckPending(card, true);
    assert.equal(card.feedback.hidden, false);
    assert.equal(card.feedback.textContent, 'Checking balance...');
    await Promise.resolve();
    assert.equal(requests.length, 2);
    requests[1].resolve(previous);
    await unchanged;
    assertCheckPending(card, false);
    assert.equal(card.feedback.hidden, false);
    assert.equal(card.feedback.textContent, 'Balance checked. The last reported count is unchanged.');

    const revised = card.button.click();
    await Promise.resolve();
    requests[2].resolve({ Status: 'ok', Quota: { Remaining: 41, ObservedAt: '2026-12-04T11:59:00Z' } });
    await revised;
    assert.equal(card.feedback.hidden, false);
    assert.equal(card.feedback.textContent, 'Latest reported balance loaded.');
    assertQuotaBadge(card, '41', 'warning');
    const lastDetail = card.detail.textContent;

    const failure = card.button.click();
    await Promise.resolve();
    requests[3].reject(new Error('network failure'));
    await failure;
    assertCheckPending(card, false);
    assert.equal(card.error.hidden, false);
    assert.equal(card.error.textContent, 'Could not refresh the MarketCheck balance.');
    assert.equal(card.feedback.hidden, true);
    assertQuotaBadge(card, '41', 'warning');
    assert.equal(card.detail.textContent, lastDetail, 'A failed check leaves the last observation available');
    assert.equal(requests.length, 4);
    assert.ok(requests.every(request => request.options.method === 'GET' && request.options.url === url),
        'Manual refresh does not make a paid request without live capability');
}

async function checkLiveQuota() {
    const token = { value: 'appraisal-form-token' };
    const { requests, refresh } = setupQuota(token);
    const inventory = quotaCard(true);
    const history = quotaCard(true);
    const batch = quotaCard();
    const cards = [inventory, history, batch];
    const reads = cards.map(card => refresh(card.container));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].options.method, 'GET');
    requests[0].resolve({ Status: 'ok', Quota: { Remaining: null } });
    await Promise.all(reads);
    for (const card of [inventory, history]) {
        assert.equal(card.panel.hidden, false, 'The check button is accessible without an observed count');
        assertUnavailableQuotaBadge(card);
        assert.equal(card.badge.hidden, false);
        assert.equal(card.button.disabled, false);
        assert.equal(card.button.getAttribute('title'), reportedLabel);
        assert.equal(card.button.getAttribute('aria-label'), reportedLabel);
    }
    assertEmptyQuota(batch);

    const cached = inventory.button.click();
    await Promise.resolve();
    assert.equal(requests.length, 2, 'A click refreshes cached data on an older backend');
    assert.equal(requests[1].options.url, url);
    assert.equal(requests[1].options.method, 'GET');
    assert.equal(requests[1].options.data, undefined);
    requests[1].resolve({ Status: 'ok', Quota: { Remaining: null, CanCheckLive: true } });
    await cached;
    assert.equal(inventory.feedback.hidden, false);
    assert.equal(inventory.feedback.textContent, 'No current balance has been reported.');
    for (const card of [inventory, history]) {
        assertUnavailableQuotaBadge(card);
        assert.equal(card.button.getAttribute('title'), liveDisclosure);
        assert.equal(card.button.getAttribute('aria-label'), liveDisclosure);
    }

    const live = inventory.button.click();
    assert.equal(history.button.click(), live, 'Concurrent clicks coalesce across registered cards');
    assert.equal(refresh(batch.container, true), live, 'A passive refresh joins the active check');
    assertCheckPending(inventory, true);
    assert.equal(inventory.feedback.hidden, false);
    assert.equal(inventory.feedback.textContent, 'Checking balance...');
    await Promise.resolve();
    assert.equal(requests.length, 3, 'One explicit action makes one POST after capability is advertised');
    const { options } = requests[2];
    assert.equal(options.url, liveUrl);
    assert.equal(options.method, 'POST');
    assert.deepEqual(Object.entries(options.data), [['__RequestVerificationToken', token.value]]);
    requests[2].resolve({ Status: 'ok', Quota: { Remaining: 42, CanCheckLive: true } });
    await live;
    cards.forEach(card => assertQuotaBadge(card, '42', 'warning'));
    assertCheckPending(inventory, false);
    assert.equal(inventory.feedback.hidden, false);
    assert.equal(inventory.feedback.textContent, 'Live balance checked.');

    const failure = history.button.click();
    await Promise.resolve();
    assert.equal(requests.length, 4);
    requests[3].reject(new Error('network failure'));
    await failure;
    assert.equal(history.error.hidden, false);
    assert.match(history.error.textContent, /live balance check failed/i);
    assert.equal(history.button.disabled, false);
    cards.forEach(card => assertQuotaBadge(card, '42', 'warning'));

    token.value = '';
    await inventory.button.click();
    assert.equal(requests.length, 4, 'Missing form token prevents the POST');
    assert.equal(inventory.error.hidden, false);
    assert.match(inventory.error.textContent, /refresh the page/i);

    const expired = refresh(inventory.container, true);
    assert.equal(requests[4].options.method, 'GET', 'A forced read stays passive with a live-capable backend');
    requests[4].resolve({ Status: 'ok', Quota: { Remaining: 42, ResetAt: '2026-12-04T12:00:00Z' } });
    await expired;
    for (const card of [inventory, history]) {
        assertUnavailableQuotaBadge(card);
        assert.equal(card.panel.hidden, false);
        assert.equal(card.badge.hidden, false);
        assert.equal(card.button.disabled, false);
        assert.equal(card.button.getAttribute('title'), reportedLabel);
    }
    assertHiddenQuota(batch);
}

function checkStandaloneQuota() {
    const partial = fs.readFileSync(path.join(__dirname, '../Views/Majordome/_AppraisalQuota.cshtml'), 'utf8');
    const cardTag = partial.match(/<div\b[^>]*\bdata-appraisal-quota-url\b[^>]*>/)?.[0];
    assert.ok(cardTag, 'The shared quota partial includes a card');
    assert.match(cardTag, /hidden="@\(!canCheckLive\)"/);
    assert.match(cardTag, /data-appraisal-quota-url="@Url\.Action\("AppraisalQuota", "Majordome"\)"/);
    assert.match(cardTag, /data-appraisal-live-quota-url="@\(canCheckLive \? Url\.Action\("AppraisalQuotaRefresh", "Majordome"\) : null\)"/);
    const badge = partial.match(/<div\b([^>]*\bdata-appraisal-quota-badge\b[^>]*)>([\s\S]*?)<\/div>/);
    assert.ok(badge, 'The quota partial includes a pill wrapper');
    const [, badgeAttributes, badgeContent] = badge;
    assert.match(badgeAttributes, /\bclass="[^"]*\brounded-pill\b/);
    assert.doesNotMatch(badgeAttributes, /\shidden\b/);
    assert.match(badgeContent, /<span\b[^>]*\bdata-appraisal-quota-value hidden>\s*<\/span>/);
    const checkButton = badgeContent.match(/<button\b([^>]*\bdata-appraisal-live-quota-check\b[^>]*)>([\s\S]*?)<\/button>/);
    assert.ok(checkButton, 'The same pill wraps the count and live check button');
    const [buttonMarkup, attributes, content] = checkButton;
    assert.match(attributes, /\btype="button"/);
    assert.match(attributes, /\bclass="[^"]*\bcopyable-trigger\b/);
    assert.equal(attributes.match(/\btitle="([^"]*)"/)?.[1], reportedLabel);
    assert.equal(attributes.match(/\baria-label="([^"]*)"/)?.[1], reportedLabel);
    assert.match(content.trim(), /^<i class="bi bi-arrow-clockwise" aria-hidden="true" data-appraisal-quota-refresh-icon><\/i>\s*<span class="spinner-border spinner-border-sm" aria-hidden="true" data-appraisal-quota-spinner hidden><\/span>$/);
    assert.doesNotMatch(partial.replace(buttonMarkup, ''), /Check live balance|Uses 1 MarketCheck call|Data fees may apply/,
        'The fee disclosure remains in the tooltip and accessible name, with no visible caption');
    assert.doesNotMatch(partial, /<form\b|AntiForgeryToken/, 'The confirmation dialog can include the partial inside its form');
    assert.doesNotMatch(partial, /Checking|Unavailable/);
    const feedbackTag = partial.match(/<[^>]*\bdata-appraisal-quota-feedback\b[^>]*>/)?.[0];
    assert.ok(feedbackTag, 'The shared quota partial has a manual-check status');
    assert.match(feedbackTag, /role="status"/);
    assert.match(feedbackTag, /\shidden\b/);

    const view = fs.readFileSync(path.join(__dirname, '../Views/Majordome/Appraisal.cshtml'), 'utf8');
    const start = view.indexOf('id="price-research"');
    const end = view.indexOf('</main>', start);
    assert.ok(start >= 0 && end > start);
    const page = view.slice(start, end);
    assert.ok(page.includes('Html.Partial("_BatchAppraisalControls")'));
    const controls = fs.readFileSync(path.join(__dirname, '../Views/Majordome/_BatchAppraisalControls.cshtml'), 'utf8');
    const quota = controls.indexOf('Html.Partial("_AppraisalQuota"');
    assert.ok(quota >= 0 && quota < controls.search(/\bclass="[^"]*\btab-content\b/),
        'The standalone quota appears above the appraisal controls');
    assert.doesNotMatch(controls, /id="pr-multiple-mode"/);
    function tagWithId(markup, id) {
        const tag = markup.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`))?.[0];
        assert.ok(tag, `Appraisal controls include ${id}`);
        return tag;
    }
    assert.match(tagWithId(page, 'pr-appraisal-tabs'), /role="tablist"/);
    for (const mode of ['individual', 'multiple']) {
        const tab = tagWithId(page, `pr-${mode}-tab`);
        const panel = tagWithId(controls, `pr-${mode}-inputs`);
        assert.match(tab, /<button\b/);
        assert.match(tab, /role="tab"/);
        assert.match(tab, /data-bs-toggle="tab"/);
        assert.match(tab, new RegExp(`data-bs-target="#pr-${mode}-inputs"`));
        assert.match(tab, new RegExp(`aria-selected="${mode === 'individual'}"`));
        assert.match(panel, /class="[^"]*\btab-pane\b/);
        assert.match(panel, /role="tabpanel"/);
        assert.match(panel, new RegExp(`aria-labelledby="pr-${mode}-tab"`));
    }

    const researchForm = {};
    const root = { querySelector: selector => selector === '[data-appraisal-research-form]' ? researchForm : {} };
    const document = { getElementById: id => id === 'price-research' ? root : {} };
    const refreshes = [];
    let handlers;
    const window = {
        location: { search: '' },
        majordomeAppraisalQuota: {
            refresh(container, force = false) {
                refreshes.push([container, force]);
                return Promise.resolve();
            }
        },
        majordomeAppraisalResearch: {
            createMarket: () => ({}),
            bindForm(form, callbacks) {
                assert.equal(form, researchForm);
                handlers = callbacks;
                return { fields: {}, refreshSubmit() {} };
            }
        }
    };
    const script = fs.readFileSync(path.join(__dirname, '../Scripts/majordome-appraisal.js'), 'utf8');
    vm.runInNewContext(script, { document, window, URLSearchParams });

    assert.deepEqual(refreshes, [[root, false]], 'Opening the page reads quota for the page card');
    handlers.complete(false);
    assert.deepEqual(refreshes, [[root, false], [root, true]], 'Completed research rereads quota');
}

function checkHealthQuota() {
    const view = fs.readFileSync(path.join(__dirname, '../Views/Health/Index.cshtml'), 'utf8');
    const start = view.indexOf('function refreshMarketCheckQuota(');
    const end = view.indexOf('$(function () {', start);
    assert.ok(start >= 0 && end > start);
    const refreshScript = view.slice(start, end)
        .replace(/@Url\.Action\("([^"]+)",\s*"Health"\)/g, '/Health/$1');
    const initialCapability = view.match(/\blet marketCheckCanCheckLive = false;/)?.[0];
    assert.ok(initialCapability, 'Health starts in passive mode');
    const bindings = view.match(/\$\("#btnRefreshMarketCheckQuota"\)\.on\("click",[^\n]+\r?\n\s*refreshMarketCheckQuota\(\);/)?.[0];
    assert.ok(bindings, 'Health wires an explicit click and a separate automatic read');
    assert.match(view, /id="marketCheckQuotaToken" hidden>@Html\.AntiForgeryToken\(\)/);
    assert.match(view, /id="marketCheckQuotaButtonLabel">Refresh count<\/span>/);
    assert.match(view, /id="marketCheckQuotaCheckCost"[^>]*\shidden>Uses 1 MarketCheck call\. Data fees may apply\./);

    function element() {
        return {
            length: 1, disabled: false, hidden: false, content: '',
            prop(name, value) { if (arguments.length === 1) return this[name]; this[name] = value; return this; },
            html(value) { if (!arguments.length) return this.content; this.content = value; return this; },
            text(value) { this.content = value; return this; },
            empty() { this.content = ''; return this; },
            on(name, callback) { assert.equal(name, 'click'); this.click = callback; return this; }
        };
    }
    const button = element();
    const count = element();
    const error = element();
    const label = element();
    const fee = element();
    const nodes = {
        '#btnRefreshMarketCheckQuota': button,
        '#marketCheckQuotaCount': count,
        '#marketCheckQuotaDetail': element(),
        '#marketCheckQuotaLiveError': error,
        '#marketCheckQuotaButtonLabel': label,
        '#marketCheckQuotaCheckCost': fee,
        "#marketCheckQuotaToken input[name='__RequestVerificationToken']": { val: () => 'health-form-token' }
    };
    const $ = selector => nodes[selector];
    const requests = [];
    $.ajax = options => {
        const request = { options };
        requests.push(request);
        return {
            done(callback) { request.done = callback; return this; },
            fail(callback) { request.fail = callback; return this; },
            always(callback) { request.always = callback; return this; }
        };
    };
    vm.runInNewContext(`${initialCapability}\n${refreshScript}\n${bindings}`, { $, parseNetDate: () => null });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].options.url, '/Health/MarketCheckQuota');
    assert.equal(requests[0].options.method, 'GET');
    assert.equal(requests[0].options.data, undefined);
    requests[0].done({ Status: 'ok', Quota: { Remaining: 100 } });
    requests[0].always();
    assert.equal(label.content, 'Refresh count');
    assert.equal(fee.hidden, true);

    button.click();
    assert.equal(requests.length, 2, 'Older upstreams keep the Health click passive');
    assert.equal(requests[1].options.url, '/Health/MarketCheckQuota');
    assert.equal(requests[1].options.method, 'GET');
    assert.equal(requests[1].options.data, undefined);
    requests[1].done({ Status: 'ok', Quota: { Remaining: 101, CanCheckLive: true } });
    requests[1].always();
    assert.equal(label.content, 'Check live balance');
    assert.equal(fee.hidden, false);

    button.click();
    button.click();
    assert.equal(requests.length, 3, 'A pending check prevents a second metered request');
    assert.equal(requests[2].options.url, '/Health/MarketCheckQuotaRefresh');
    assert.equal(requests[2].options.method, 'POST');
    assert.deepEqual(Object.entries(requests[2].options.data), [['__RequestVerificationToken', 'health-form-token']]);
    requests[2].fail();
    requests[2].always();
    assert.equal(count.content, '101');
    assert.equal(error.hidden, false);
    assert.equal(button.disabled, false);
}

checkQuota().then(checkReportedQuotaFeedback).then(checkLiveQuota).then(() => {
    checkStandaloneQuota();
    checkHealthQuota();
    console.log('PASS: Appraisal and Health refresh passively until live capability is advertised. Appraisal checks show feedback and preserve prior counts on failure.');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
