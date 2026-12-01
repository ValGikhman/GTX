const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const gallerySource = fs.readFileSync(path.join(__dirname, '../Scripts/majordome.js'), 'utf8');

function galleryContext(flag) {
    const context = vm.createContext({ window: { gtx: { removeBgEnabled: flag } }, console, Promise });
    vm.runInContext(gallerySource, context);
    return context;
}

async function checkBackgroundRemoval() {
    for (const flag of [false, undefined]) {
        const context = galleryContext(flag);
        context.$ = () => { throw new Error('Disabled removal reached the DOM or a request'); };
        const choice = await context.showRemoveBackgroundConfirmation({});
        assert.equal(choice.useImage, false);
        assert.equal(choice.previewToken, '');
        await context.removeImageBackground('photo.jpg');
        delete context.window.gtx;
        await context.removeImageBackground('photo.jpg');
    }

    for (const flag of [false, undefined, true]) {
        const context = galleryContext(flag);
        let markup = '';
        const container = {
            empty() {},
            html(value) { markup = value; },
            find() { return { each() {} }; }
        };
        context.$ = () => container;
        context.escapeHtml = value => String(value);
        context.toInventoryImageUrl = value => value;
        context.inventoryImageVariantUrl = value => value;
        context.getMajordomeFileNameOnly = value => value;
        context.updateGalleryDisplay = () => {};
        context.loadGallery({ Images: [{ Id: 'photo-1', Source: 'photo.jpg' }] });
        assert.equal(markup.includes('class="remove-image-background'), flag === true,
            'Gallery removal button must follow the service switch');
        assert.ok(markup.includes('class="delete-image'), 'Other gallery actions must remain available');
        assert.ok(markup.includes('class="rotate-image '), 'Image rotation must remain available');
    }

    const context = galleryContext(true);
    assert.equal(context.formatBackgroundRemovalUsd('0.1047'), '$0.1047');
    assert.equal(context.formatBackgroundRemovalUsd(0), '$0.00');
    assert.equal(context.formatBackgroundRemovalUsd(-0.01), '');
    assert.equal(context.formatBackgroundRemovalUsd(' '), '');
    assert.equal(context.formatBackgroundRemovalUsd(null), '');
}

async function checkBackgroundRemovalBalance() {
    const cases = [
        { opening: 33305, openingEstimate: 475, openingLabel: '475 estimated images remaining',
            refreshed: 33235, refreshedEstimate: 474, refreshedLabel: '474 estimated images remaining',
            cost: { amount: '0.1047', unit: 'DOLLARS' }, chargeLabel: 'Actual removal charge $0.1047.' },
        { opening: 0, openingEstimate: 0, openingLabel: '0 estimated images remaining',
            refreshedLabel: 'Image estimate unavailable', cost: { amount: 70, unit: 'CREDITS' } },
        { opening: null, openingLabel: 'Image estimate unavailable', refreshed: 5, refreshedLabel: 'Image estimate unavailable' },
        { opening: null, openingDiagnostic: 'Leonardo denied access to the balance (HTTP 403).',
            openingLabel: 'Leonardo denied access to the balance (HTTP 403).', refreshed: null, refreshedLabel: 'Image estimate unavailable' }
    ];
    for (const scenario of cases) {
        const context = galleryContext(true);
        const selectorForModal = '#majordomeRemoveBackgroundModal';
        const elements = new Map();
        function element(selector) {
            if (!elements.has(selector)) {
                const collection = {
                    handlers: {}, properties: {},
                    get() { return {}; },
                    find: element,
                    first() { return this; },
                    on(event, handler) { this.handlers[event] = handler; return this; },
                    one(event, handler) { return this.on(event, handler); },
                    prop(name, value) { this.properties[name] = value; return this; },
                    text(value) { this.content = value; return this; },
                    toggleClass(name, enabled) { this[name] = enabled; return this; }
                };
                for (const method of ['append', 'attr', 'each', 'remove', 'addClass', 'removeClass', 'html']) {
                    collection[method] = function () { return this; };
                }
                elements.set(selector, collection);
            }
            return elements.get(selector);
        }
        context.$ = element;
        context.escapeHtml = String;
        context.Image = class { set src(value) { this.onload(); } };
        context.window.requestAnimationFrame = callback => callback();
        context.window.bootstrap = { Modal: { getOrCreateInstance: () => ({
            show() {}, hide() { element(selectorForModal).handlers['hidden.bs.modal'](); }
        }) } };

        let accountRequests = 0;
        let finishRefresh;
        const pendingRefresh = new Promise(resolve => { finishRefresh = resolve; });
        const choice = context.showRemoveBackgroundConfirmation({
            originalUrl: '/original.png',
            getAccountInfo: async () => {
                accountRequests++;
                const isRefresh = accountRequests > 1;
                if (isRefresh) await pendingRefresh;
                const amount = isRefresh ? scenario.refreshed : scenario.opening;
                const estimate = isRefresh ? scenario.refreshedEstimate : scenario.openingEstimate;
                if (amount === undefined) throw new Error('Network error');
                const diagnostic = isRefresh ? null : scenario.openingDiagnostic;
                return { success: true, canRemoveBackground: true, accountVerified: !diagnostic, balanceMessage: diagnostic,
                    balance: amount === null ? null : { amount, unit: 'CREDITS' },
                    estimatedImages: estimate ?? null, estimatedPricePerImageUsd: 0.1047 };
            },
            createPreview: async () => ({ previewToken: 'preview-id', previewUrl: '/preview.png', cost: scenario.cost })
        });
        await new Promise(setImmediate);
        const toggle = element('.majordome-remove-bg-switch');
        const balance = element('.majordome-remove-bg-token-total');
        const price = element('.majordome-remove-bg-estimate-detail');
        const charge = element('.majordome-remove-bg-token-detail');
        assert.equal(toggle.properties.disabled, false, 'Zero or missing balance must still allow previews');
        assert.equal(balance.content, scenario.openingLabel);
        assert.equal(price.content, 'Estimated $0.1047 per background removal.');
        assert.equal(charge.content, undefined);

        await toggle.handlers.change.call({ checked: true });
        assert.equal(accountRequests, 2, 'Preview creation must refresh the reported balance');
        assert.equal(balance.content, 'Refreshing images remaining...');
        assert.equal(price.content, 'Estimated $0.1047 per background removal.');
        assert.equal(charge.content, scenario.chargeLabel || '');
        const use = element('.majordome-remove-bg-use');
        assert.equal(use['d-none'], false, 'A pending balance request must not block the preview action');
        finishRefresh();
        await new Promise(setImmediate);
        assert.equal(balance.content, scenario.refreshedLabel);
        assert.equal(price.content, 'Estimated $0.1047 per background removal.');
        assert.equal(charge.content, scenario.chargeLabel || '');
        assert.equal(use['d-none'], false, 'Balance refresh must preserve the preview action');
        use.handlers.click();
        const result = await choice;
        assert.equal(result.useImage, true);
        assert.equal(result.previewToken, 'preview-id');
    }
}

function checkHealthServiceCards() {
    const view = fs.readFileSync(path.join(__dirname, '../Views/Health/Index.cshtml'), 'utf8');
    assert.doesNotMatch(view, /dataOneEnabled|health-card-dataone|dataOneCall|refreshDataOneQuota|renderDataOneSummary/,
        'Health must not display or refresh an unsupported DataOne quota');
    const script = view.slice(view.lastIndexOf('<script>') + '<script>'.length, view.lastIndexOf('</script>'))
        .replace(/@Url\.Action\("([^"]+)",\s*"([^"]+)"\)/g, '/$2/$1');
    let ready;
    const requests = [];
    const collections = {};
    const emptyCollection = {
        length: 0,
        prop(name, value) { return arguments.length === 1 ? false : this; }
    };
    for (const method of ['on', 'text', 'html', 'css', 'show', 'hide', 'removeClass', 'addClass', 'toggleClass', 'appendTo'])
        emptyCollection[method] = function () { return this; };
    const pending = { done() { return this; }, fail() { return this; }, always() { return this; } };
    const $ = value => {
        if (typeof value === 'function') ready = value;
        return collections[value] || emptyCollection;
    };
    $.each = (values, callback) => Object.keys(values).forEach(key => callback(key, values[key]));
    $.getJSON = () => pending;
    $.get = () => pending;
    $.ajax = options => { requests.push(options); return pending; };
    const context = vm.createContext({
        $, window: {}, document: { visibilityState: 'visible' },
        setTimeout: () => 1, clearTimeout() {}, console
    });
    vm.runInContext(script, context);
    assert.equal(typeof ready, 'function');
    ready();
    context.refreshRemoveBgBalance();
    context.refreshCloudflareBucketStats();
    context.refreshMarketCheckQuota();
    assert.equal(requests.length, 0, 'Missing service cards must not trigger optional service requests');

    context.refreshNow();
    assert.equal(requests.length, 1, 'General system health must keep polling');
    assert.equal(requests[0].url, '/Health/HealthJson');
    requests[0].success({ Totals: {}, IIS: {}, OpenAI: { Configured: false } });
    requests[0].complete();

    let count;
    let detail;
    let price;
    let account;
    let unitLabel;
    let unitHidden;
    collections['#btnRefreshRemoveBgBalance'] = { ...emptyCollection, length: 1 };
    collections['#removeBgBalanceCount'] = {
        length: 1,
        empty() { count = null; return this; },
        append() { return this; },
        text(value) { count = value; }
    };
    collections['#removeBgBalanceDetail'] = { text(value) { detail = value; } };
    collections['#removeBgPriceDetail'] = { text(value) { price = value; } };
    collections['#removeBgBalanceUnit'] = {
        addClass() { unitHidden = true; },
        removeClass() { unitHidden = false; },
        text(value) { unitLabel = value; return this; }
    };
    $.ajax = options => {
        requests.push(options);
        return {
            done(callback) { callback(account); return this; },
            fail() { return this; },
            always(callback) { callback(); }
        };
    };
    for (const [amount, estimate, verified, expected, expectedUnit, expectedDetail] of [
        [33235, 474, true, '474', 'estimated images remaining', ''],
        [70, 1, true, '1', 'estimated image remaining', ''],
        [25, 0, true, '0', 'estimated images remaining', ''],
        [1234, null, true, 'Key verified', null, 'Image estimate unavailable.'],
        [null, null, true, 'Key verified', null, 'Image estimate unavailable.'],
        [null, null, false, null, null, 'Account lookup failed.']
    ]) {
        account = { success: true, canRemoveBackground: true, accountVerified: verified,
            balance: amount === null ? null : { amount, unit: 'CREDITS' },
            estimatedImages: estimate, estimatedPricePerImageUsd: 0.1047, balanceMessage: 'Account lookup failed.' };
        context.refreshRemoveBgBalance();
        assert.equal(requests.at(-1).url, '/Majordome/GetRemoveBgAccount');
        assert.equal(count, expected);
        assert.equal(detail, expectedDetail);
        assert.equal(price, 'Estimated $0.1047 per background removal.');
        assert.equal(unitHidden, expectedUnit === null);
        if (!unitHidden) assert.equal(unitLabel, expectedUnit);
    }
}

async function checkBackgroundRemovalBatchStopsOnPayment() {
    const view = fs.readFileSync(path.join(__dirname, '../Views/Majordome/Inventory.cshtml'), 'utf8');
    const requests = [];
    const context = vm.createContext({
        root: '/',
        formatBackgroundRemovalUsd: galleryContext(true).formatBackgroundRemovalUsd,
        postMajordome: async (url, data) => {
            requests.push([url, data.stock]);
            return { success: false, paymentRequired: true, message: 'Leonardo requires payment.' };
        },
        runMajordomeBulkItem: async (job, item) => {
            await assert.rejects(context.removeMajordomeFirstImageBackground(item, job), /requires payment/);
        }
    });
    const preview = view.indexOf('async function removeMajordomeFirstImageBackground(');
    const sequence = view.indexOf('async function runMajordomeBulkSequential(');
    const accountLabel = view.indexOf('function getMajordomeRemoveBackgroundAccountLabel(');
    assert.ok(preview >= 0 && sequence > preview);
    assert.ok(accountLabel >= 0);
    vm.runInContext(view.slice(accountLabel, view.indexOf('function renderMajordomeRemoveBackgroundSelection(', accountLabel)), context);
    assert.equal(context.getMajordomeRemoveBackgroundAccountLabel({ accountReady: true,
        openingEstimate: '0 estimated images', openingBalance: '25 credits' }), '0 estimated images before this batch');
    assert.equal(context.getMajordomeRemoveBackgroundAccountLabel({ accountReady: true,
        openingBalance: '25 credits' }), 'Image estimate unavailable');
    assert.equal(context.formatMajordomeRemoveBackgroundPriceEstimate(0.1047, 3), 'Estimated $0.1047 per background removal, $0.3141 for the selection.');
    assert.equal(context.formatMajordomeRemoveBackgroundPriceEstimate(0.1047, 0), 'Estimated $0.1047 per background removal.');
    vm.runInContext(view.slice(preview, view.indexOf('function getMajordomeBulkVehicleByStock(', preview)), context);
    vm.runInContext(view.slice(sequence, view.indexOf('async function startMajordomeBulkJob(', sequence)), context);
    const job = { items: [{ Stock: 'V1', Source: '1.png' }, { Stock: 'V2', Source: '2.png' }], config: {} };
    await context.runMajordomeBulkSequential(job);
    assert.deepEqual(requests, [['/Majordome/RemoveImageBackground', 'V1']]);
}

(async () => {
    await checkBackgroundRemoval();
    await checkBackgroundRemovalBalance();
    checkHealthServiceCards();
    await checkBackgroundRemovalBatchStopsOnPayment();
    console.log('PASS: Background removal switch, remaining image and USD estimates, actual USD charges, batch stop, and system polling.');
})().catch(error => { console.error(error); process.exitCode = 1; });
