const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function source(file) {
    return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}

for (const canAppraise of [true, false]) {
    let options;
    const grid = {
        length: 1,
        data: () => undefined,
        addGrid(value) { options = value; }
    };
    const jQuery = () => grid;
    jQuery.fn = { addGrid: grid.addGrid };
    const window = {};
    vm.runInNewContext(source('Scripts/majordome-inventory-grid.js'), { jQuery, window });

    assert.ok(window.majordomeInventoryAddGrid.initialize([], { canAppraise }));
    const appraisal = options.columns.find(column => column.field === 'Appraisal');
    assert.equal(Boolean(appraisal), canAppraise);
    if (canAppraise) {
        const historyIndex = options.columns.findIndex(column => column.field === 'PriceHistory');
        assert.ok(historyIndex >= 0);
        assert.equal(options.columns[historyIndex + 1], appraisal);
        assert.equal(appraisal.template, '#majordome-add-grid-appraisal-template');
        const classes = [appraisal.columnClass, appraisal.headerClass, appraisal.cellClass].join(' ');
        assert.doesNotMatch(classes, /\bd-(?:[a-z]+-)?none\b|\bmajordome-inventory-col-(?:md|xl)\b/);
    }
}

const inventoryView = source('Views/Majordome/Inventory.cshtml');
const tasksToggleStart = inventoryView.indexOf('function renderMajordomeActionToggle(');
const tasksStart = inventoryView.indexOf('function renderMajordomeActionButtons(');
const rowStart = inventoryView.indexOf('function buildMajordomeInventoryGridRow(');
const rowEnd = inventoryView.indexOf('function majordomeHistoryContents(', rowStart);
assert.ok(tasksToggleStart >= 0 && tasksStart > tasksToggleStart && rowStart > tasksStart && rowEnd > rowStart, 'Locate the Majordome Tasks and row renderers');

const emptyText = () => '';
const rowRenderer = vm.createContext({
    normalizeVehicle: vehicle => vehicle,
    buildMajordomeVehicleSearchObject: vehicle => vehicle,
    safeText: value => String(value ?? ''),
    buildVehicleSearch: emptyText,
    buildVehicleTokenSearch: emptyText,
    hasStory: () => false,
    hasDataOne: () => false,
    toMajordomeCounter: () => 0,
    getMajordomeGtxBadgeInfo: () => ({ toneClass: '', label: '' }),
    normalizeMajordomeGtxValue: emptyText,
    getMajordomeDaysToneClass: emptyText,
    getMajordomeDaysIconClass: emptyText,
    getMajordomeStatusDotInfo: label => ({ label }),
    formatPurchaseDate: emptyText,
    expandedMajordomeHistoryStocks: {},
    majordomeHistoryCache: {},
    hasMajordomeImage: () => false,
    escapeHtml: value => String(value).replace(/"/g, '&quot;'),
    renderMajordomeStatusDots: emptyText,
    majordomeBulkToolbarBusy: false,
    document: { getElementById: () => ({}) },
    window: {
        gtxInventoryHistory: { normalizeStockKey: String, renderPanel: emptyText },
        majordomeVehicleCells: { renderDetailsButton: () => '<button>Vehicle details</button>' }
    }
});
vm.runInContext(inventoryView.slice(tasksToggleStart, rowEnd), rowRenderer);

const tasks = rowRenderer.renderMajordomeActionButtons({ Stock: 'GTX17', VIN: '1HGCM82633A004352' });
for (const action of ['js-amm-edit-inventory', 'Vehicle details', 'js-amm-upload-trigger', 'js-amm-delete-images',
    'js-amm-decode-dataone', 'js-amm-delete-dataone', 'js-amm-create-story', 'js-amm-delete-story']) {
    assert.ok(tasks.includes(action), `Tasks retains ${action}`);
}
assert.doesNotMatch(tasks, /js-amm-appraise|majordomeInventoryAppraisalModal|>Appraisal</);

const savedRow = rowRenderer.buildMajordomeInventoryGridRow({ Stock: 'GTX"17', HasSavedAppraisal: true, HistoryStatuses: ['Updated'] });
const savedButton = savedRow.AppraisalHtml;
assert.match(savedButton, /js-amm-appraise" data-saved-appraisal data-stock="GTX&quot;17"/);
assert.match(savedButton, /aria-controls="majordomeInventoryAppraisalModal"/);
assert.match(savedButton, />View\s*<\/button>/);
const appraiseButton = rowRenderer.buildMajordomeInventoryGridRow({ Stock: 'GTX18' }).AppraisalHtml;
assert.match(appraiseButton, /data-stock="GTX18"/);
assert.match(appraiseButton, /aria-controls="majordomeInventoryAppraisalModal"/);
assert.match(appraiseButton, />Appraise\s*<\/button>/);
assert.doesNotMatch(appraiseButton, /data-saved-appraisal/);
const historyButtonClasses = savedRow.PriceHistoryHtml.match(/class="([^"]+) js-majordome-price-history"/)[1];
assert.match(historyButtonClasses, /\bgtx-action-button\b/);
assert.match(savedRow.ActionsHtml, /\bgtx-action-button\b/);
for (const button of [savedButton, appraiseButton]) {
    assert.equal(button.match(/class="([^"]+) js-amm-appraise"/)[1], historyButtonClasses);
}

let focusedField;
const fields = Object.fromEntries(
    Object.entries({ vin: '', miles: '', zip: '45201', radius: '50', __RequestVerificationToken: 'form-token' })
        .map(([name, value]) => [name, {
            value, defaultValue: value,
            addEventListener() {},
            focus() { focusedField = name; }
        }])
);
const formEvents = {};
const submitLabel = { textContent: 'Research' };
const submit = { querySelector: () => submitLabel };
let submitCalls = 0;
const form = {
    action: '/Majordome/AppraisalResearch',
    elements: { namedItem: name => fields[name] },
    querySelector: () => submit,
    addEventListener: (event, handler) => { formEvents[event] = handler; },
    reset() { Object.values(fields).forEach(field => { field.value = field.defaultValue; }); },
    setAttribute() {},
    checkValidity: () => true,
    reportValidity: () => true,
    requestSubmit() {
        submitCalls++;
        formEvents.submit({ preventDefault() {} });
    }
};

const recordedAt = {};
const recorded = { querySelector: () => recordedAt };
const results = { querySelector: () => recorded };
const elements = {
    '[data-appraisal-research-form]': form,
    '[data-inventory-appraisal-result]': results
};
const modal = {
    dataset: { documentaryFee: '250' },
    querySelector(selector) { return elements[selector] ??= {}; }
};
const modalEvents = {};
const modalBinding = {
    on(event, handler) { modalEvents[event] = handler; return this; }
};
const requests = [];
const jQuery = target => typeof target === 'function' ? target() : modalBinding;
jQuery.fn = { addGrid() {} };
jQuery.ajax = options => {
    const handlers = {};
    const request = {
        ...options,
        done(handler) { handlers.done = handler; return this; },
        fail(handler) { handlers.fail = handler; return this; },
        always(handler) { handlers.always = handler; return this; },
        resolve(payload) { handlers.done(payload); handlers.always(); },
        abort() { handlers.fail({}, 'abort'); handlers.always(); }
    };
    requests.push(request);
    return request;
};
const rendered = [];
const window = {
    jQuery,
    bootstrap: { Modal: { getOrCreateInstance: () => ({ show: () => modalEvents['shown.bs.modal']() }) } }
};
const document = {
    getElementById: id => id === 'majordomeInventoryAppraisalModal' ? modal : null,
    contains: () => true
};
const context = vm.createContext({ jQuery, window, document, URLSearchParams });
vm.runInContext(source('Scripts/majordome-appraisal-research.js'), context);
window.majordomeAppraisalResearch.createMarket = () => ({
    clear() {},
    show(...args) { rendered.push(args); }
});
vm.runInContext(source('Scripts/majordome-inventory-appraisal.js'), context);

const vin = '1HGCM82633A004352';
const vehicle = { Stock: 'GTX17', VIN: vin, Mileage: 42000, Year: 2020, Make: 'Honda', Model: 'Accord' };
let focusRestored = false;
const trigger = { focus: () => { focusRestored = true; } };
const saved = [];
const onSaved = (...args) => { saved.push(args); };
window.majordomeInventoryAppraisal.open(vehicle, trigger, undefined, { savedOnly: true, onSaved });

assert.equal(submitCalls, 0, 'Opening a saved appraisal does not submit a market research request');
assert.equal(requests.length, 1);
assert.equal(requests[0].url, form.action);
assert.equal(requests[0].method, 'POST');
assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[0].data)), {
    vin, stock: 'GTX17', __RequestVerificationToken: 'form-token', savedOnly: 'true'
});

const appraisedAtUtc = '2026-12-03T16:18:00Z';
const report = { data: { marketcheck_price: 22750 }, request: { vin, miles: 39000, zip: '40502', radius: 75 }, appraisedAtUtc };
requests[0].resolve(report);
assert.equal(results.hidden, false);
assert.equal(recordedAt.dateTime, '2026-12-03T16:18:00.000Z');
assert.equal(fields.miles.value, 39000);
assert.equal(fields.zip.value, '40502');
assert.equal(fields.radius.value, 75);
assert.equal(rendered[0][0], report.data);
assert.deepEqual({ ...rendered[0][1] }, { Vin: vin, Miles: 39000, Zip: '40502', Radius: 75 });
modalEvents['hidden.bs.modal']();
assert.deepEqual(saved, [['GTX17', vin, trigger]]);
assert.ok(focusRestored);

window.majordomeInventoryAppraisal.open(vehicle, trigger);
assert.equal(submitCalls, 0, 'Opening Appraise does not submit a market research request');
assert.equal(requests.length, 1);
assert.equal(fields.vin.value, vin);
assert.equal(fields.vin.readOnly, true);
assert.equal(fields.miles.value, 42000);
assert.equal(focusedField, 'miles');

form.requestSubmit();
assert.equal(submitCalls, 1);
assert.equal(requests.length, 2);
assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[1].data)), {
    vin, stock: 'GTX17', __RequestVerificationToken: 'form-token', miles: '42000', zip: '45201', radius: '50'
});
requests[1].abort();

window.majordomeInventoryAppraisal.open({ ...vehicle, VIN: '' }, trigger);
assert.equal(focusedField, 'vin');
assert.equal(requests.length, 2);

console.log('PASS: The Appraisal column honors permissions, opens saved reports without research, and waits for manual research submission.');
