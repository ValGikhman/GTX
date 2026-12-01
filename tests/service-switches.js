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
    assert.equal(context.formatBackgroundRemovalAmount({ amount: '0.1047', unit: 'DOLLARS' }), '$0.1047');
    assert.equal(context.formatBackgroundRemovalAmount({ amount: '1', unit: 'CREDITS' }), '1 credit');
    assert.equal(context.formatBackgroundRemovalAmount({ amount: 0, unit: 'CREDITS' }), '0 credits');
    assert.equal(context.formatBackgroundRemovalAmount({ amount: null, unit: 'DOLLARS' }), '');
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
    for (const method of ['on', 'text', 'html', 'css', 'show', 'hide', 'removeClass', 'addClass', 'toggleClass'])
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
    context.refreshRemoveBgConfiguration();
    context.refreshCloudflareBucketStats();
    context.refreshMarketCheckQuota();
    assert.equal(requests.length, 0, 'Missing service cards must not trigger optional service requests');

    context.refreshNow();
    assert.equal(requests.length, 1, 'General system health must keep polling');
    assert.equal(requests[0].url, '/Health/HealthJson');
    requests[0].success({ Totals: {}, IIS: {}, OpenAI: { Configured: false } });
    requests[0].complete();

    let status;
    let detail;
    collections['#btnRefreshRemoveBgConfiguration'] = { ...emptyCollection, length: 1 };
    collections['#removeBgConfigurationStatus'] = { length: 1, text(value) { status = value; } };
    collections['#removeBgConfigurationDetail'] = { text(value) { detail = value; } };
    $.ajax = options => {
        requests.push(options);
        return {
            done(callback) { callback({ success: true, canRemoveBackground: true }); return this; },
            fail() { return this; },
            always(callback) { callback(); }
        };
    };
    context.refreshRemoveBgConfiguration();
    assert.equal(requests[1].url, '/Majordome/GetRemoveBgAccount');
    assert.equal(status, 'Configured');
    assert.equal(detail, 'API key is set in GTX.');
}

async function checkBackgroundRemovalBatchStopsOnPayment() {
    const view = fs.readFileSync(path.join(__dirname, '../Views/Majordome/Inventory.cshtml'), 'utf8');
    const requests = [];
    const context = vm.createContext({
        root: '/',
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
    assert.ok(preview >= 0 && sequence > preview);
    vm.runInContext(view.slice(preview, view.indexOf('function getMajordomeBulkVehicleByStock(', preview)), context);
    vm.runInContext(view.slice(sequence, view.indexOf('async function startMajordomeBulkJob(', sequence)), context);
    const job = { items: [{ Stock: 'V1', Source: '1.png' }, { Stock: 'V2', Source: '2.png' }], config: {} };
    await context.runMajordomeBulkSequential(job);
    assert.deepEqual(requests, [['/Majordome/RemoveImageBackground', 'V1']]);
}

(async () => {
    await checkBackgroundRemoval();
    checkHealthServiceCards();
    await checkBackgroundRemovalBatchStopsOnPayment();
    console.log('PASS: Background removal switch, Leonardo charge formatting and batch stop, Health configuration and system polling.');
})().catch(error => { console.error(error); process.exitCode = 1; });
