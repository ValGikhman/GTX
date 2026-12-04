const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const url = '/Majordome/AppraisalQuota';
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

function quotaCard() {
    const classes = new Set();
    const panelClasses = new Set();
    const value = { textContent: '', classList: mockClassList(classes) };
    const detail = { textContent: '' };
    const elements = {
        '[data-appraisal-quota-value]': value,
        '[data-appraisal-quota-detail]': detail
    };
    const panel = {
        hidden: true,
        classList: mockClassList(panelClasses),
        dataset: { appraisalQuotaUrl: url },
        querySelector: selector => elements[selector]
    };
    return {
        container: { querySelector: selector => selector === '[data-appraisal-quota-url]' ? panel : null },
        value,
        detail,
        classes,
        panel,
        panelClasses
    };
}

function assertQuotaBadge(card, value, tone) {
    assert.equal(card.panel.hidden, false);
    assert.ok(card.panelClasses.has('d-flex'));
    assert.equal(card.value.textContent, value);
    assert.deepEqual([...card.classes], [`text-bg-${tone}`]);
}

function assertHiddenQuota(card) {
    assert.equal(card.panel.hidden, true);
    assert.ok(!card.panelClasses.has('d-flex'));
}

function assertEmptyQuota(card) {
    assertHiddenQuota(card);
    assert.equal(card.value.textContent, '');
    assert.equal(card.detail.textContent, '');
}

async function checkQuota() {
    const requests = [];
    const jQuery = {
        ajax(options) {
            return new Promise((resolve, reject) => { requests.push({ options, resolve, reject }); });
        }
    };
    const window = {};
    const script = fs.readFileSync(path.join(__dirname, '../Scripts/majordome-appraisal-quota.js'), 'utf8');
    vm.runInNewContext(script, { jQuery, window, Date: TestDate });
    const { refresh } = window.majordomeAppraisalQuota;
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
}

function checkStandaloneQuota() {
    const partial = fs.readFileSync(path.join(__dirname, '../Views/Majordome/_AppraisalQuota.cshtml'), 'utf8');
    const cardTag = partial.match(/<div\b[^>]*\bdata-appraisal-quota-url\b[^>]*>/)?.[0];
    assert.ok(cardTag, 'The shared quota partial includes a card');
    assert.match(cardTag, /\shidden\b/);
    assert.doesNotMatch(cardTag, /\bd-flex\b/);
    assert.match(partial, /data-appraisal-quota-value>\s*<\/span>/);
    assert.doesNotMatch(partial, /Checking|Unavailable/);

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

checkQuota().then(() => {
    checkStandaloneQuota();
    console.log('PASS: Appraisal quota displays observed counts, shares or refreshes quota reads, and updates on the standalone page.');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
