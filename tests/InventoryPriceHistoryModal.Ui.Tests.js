const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../Scripts/inventory-price-history.js'), 'utf8');
const vin = '1ABCDEFGH23456789';
const saved = { id: 17, appraisedAtUtc: '2026-12-05T12:00:00Z', estimatedPrice: 23000, suggestedPrice: 21500, miles: 28000 };

function request(options) {
    const handlers = {};
    return {
        options,
        done(callback) { handlers.done = callback; return this; },
        fail(callback) { handlers.fail = callback; return this; },
        always(callback) { handlers.always = callback; return this; },
        resolve(value) { handlers.done(value); handlers.always?.(); },
        reject(xhr, status) { handlers.fail(xhr, status); handlers.always?.(); },
        abort() { this.aborted = true; this.reject({}, 'abort'); }
    };
}

function setup(canAppraise = true) {
    const elements = new Map();
    function jquery(selector) {
        if (!elements.has(selector)) {
            const events = new Map();
            const classes = new Set();
            const attributes = new Map();
            const node = {
                setAttribute: (name, value) => attributes.set(name, value),
                removeAttribute: name => attributes.delete(name)
            };
            elements.set(selector, {
                0: node,
                length: selector === '#majordomePriceHistoryAppraisal' && !canAppraise ? 0 : 1,
                classes,
                find: jquery,
                filter() { return this; },
                on(name, callback) { events.set(name, callback); return this; },
                trigger(name) { events.get(name)?.call(node); return this; },
                prop(name, value) {
                    if (typeof name === 'string') node[name] = value;
                    else Object.assign(node, name);
                    return this;
                },
                text(value) { node.textContent = value; return this; },
                addClass(name) { classes.add(name); return this; },
                removeClass(name) { classes.delete(name); return this; },
                toggleClass(name, value) { return value ? this.addClass(name) : this.removeClass(name); },
                attr(name, value) {
                    if (value === undefined) return attributes.get(name);
                    attributes.set(name, value);
                    return this;
                },
                data(name) { return name === 'add-grid' ? this.grid : undefined; },
                addGrid(options, rows) {
                    if (options === 'destroy') this.grid = undefined;
                    else if (options === 'setData') this.grid.data = rows;
                    else this.grid = options;
                    return this;
                },
                val() { return 'form-token'; }
            });
        }
        return elements.get(selector);
    }

    const modal = jquery('#majordomePriceHistoryModal');
    const toggle = jquery('#majordomePriceHistoryAppraisal').attr('data-appraisal-url', '/Majordome/AppraisalEstimate');
    const confirmation = jquery('#majordomePriceHistoryAppraisalConfirm');
    const confirm = jquery('#majordomePriceHistoryAppraisalConfirmSubmit')[0];
    const appraisalControls = jquery('[data-price-history-appraisal]');
    const appraisalGrid = jquery('[data-appraisal-grid]');
    const comparablesPanel = jquery('#majordomePriceHistoryComparables').attr('data-report-url', '/Majordome/AppraisalResearch');
    const comparablesStatus = jquery('[data-price-history-comparables-status]')[0];
    const posts = [];
    const reportRequests = [];
    const renderedReports = [];
    const quotaChecks = [];
    const historyRequests = [];
    confirmation[0].showModal = () => { confirmation[0].open = true; };
    confirmation[0].close = value => {
        confirmation[0].open = false;
        confirmation[0].returnValue = value;
        confirmation.trigger('close');
    };
    jquery.ajax = options => {
        const pending = request(options);
        (options.url === '/Majordome/AppraisalResearch' ? reportRequests : posts).push(pending);
        return pending;
    };
    const window = {
        bootstrap: { Modal: { getOrCreateInstance: () => ({ show: () => modal.trigger('shown.bs.modal') }) } },
        gtxInventoryHistory: {
            normalizeStockKey: stock => stock.trim().toUpperCase(),
            buildPriceHistory: () => null
        },
        majordomeAppraisalComparables: canAppraise ? {
            create(section, height, options) {
                assert.equal(height, null, 'Saved comparables fit their rows without a fixed scroll area');
                assert.equal(options.saved, true);
                return {
                    clear() {},
                    show(data, scope) { renderedReports.push({ data, scope }); }
                };
            }
        } : undefined,
        majordomeAppraisalQuota: {
            refresh(node, force) {
                return new Promise(resolve => quotaChecks.push({ node, force, resolve }));
            }
        }
    };
    vm.runInNewContext(source, { window, jQuery: jquery, Promise });
    const priceHistory = window.gtxPriceHistory.create({
        loadHistory(stockKey) {
            const pending = request({ stockKey });
            historyRequests.push(pending);
            return pending;
        },
        getVin: () => ` ${vin.toLowerCase()} `
    });

    return {
        posts, quotaChecks, historyRequests, confirmation: confirmation[0], confirm, appraisalControls, appraisalGrid,
        reportRequests, renderedReports, comparablesStatus, comparablesPanel: comparablesPanel[0],
        open: (stock, allowAppraisal = true) => priceHistory.open(stock, 'Vehicle', null, allowAppraisal),
        close: () => modal.trigger('hide.bs.modal').trigger('hidden.bs.modal'),
        appraise: () => toggle.prop('checked', true).trigger('change')
    };
}

async function testConfirmation() {
    const modal = setup();
    modal.open(' gtx17 ');
    assert.equal(modal.historyRequests[0].options.stockKey, 'GTX17');
    assert.equal(modal.posts.length, 1);
    const lookup = modal.posts[0];
    assert.equal(lookup.options.method, 'POST');
    assert.equal(lookup.options.url, '/Majordome/AppraisalEstimate');
    assert.deepEqual({ ...lookup.options.data }, { stock: 'GTX17', __RequestVerificationToken: 'form-token' });
    lookup.resolve({ appraisals: [saved] });
    const grid = modal.appraisalGrid.grid;
    assert.deepEqual(Array.from(grid.columns, column => column.title), ['Date', 'Odometer', 'Estimated asking price', 'Suggested retail']);
    assert.equal(grid.data[0].id, saved.id);
    assert.equal(grid.rowClass(grid.data[0]), 'table-active');

    modal.appraise();
    assert.equal(modal.confirmation.open, true);
    assert.equal(modal.confirm.disabled, true);
    assert.strictEqual(modal.quotaChecks[1].node, modal.confirmation);
    assert.equal(modal.posts.length, 1);
    modal.confirmation.close('appraise');
    assert.equal(modal.posts.length, 1, 'Confirmation cannot request an appraisal before the quota check');

    modal.appraise();
    modal.quotaChecks[1].resolve();
    await Promise.resolve();
    assert.equal(modal.confirm.disabled, true, 'The previous dialog cannot enable the new confirmation');
    modal.quotaChecks[2].resolve();
    await Promise.resolve();
    assert.equal(modal.confirm.disabled, false);
    modal.confirmation.close('cancel');
    assert.equal(modal.posts.length, 1);

    modal.appraise();
    modal.quotaChecks[3].resolve();
    await Promise.resolve();
    modal.confirmation.close('appraise');
    assert.equal(modal.posts.length, 2);
    assert.deepEqual({ ...modal.posts[1].options.data }, {
        stock: 'GTX17', __RequestVerificationToken: 'form-token', requested: true, confirmedVin: vin, latestId: saved.id
    });
    modal.posts[1].resolve({ appraisals: [{ ...saved, id: 18 }, saved] });
    assert.equal(modal.quotaChecks[4].force, true);
    assert.strictEqual(modal.appraisalGrid.grid, grid, 'Reappraising updates the existing grid');
    assert.deepEqual(Array.from(grid.data, row => row.id), [18, 17]);
    assert.deepEqual(Array.from(grid.data, grid.rowClass), ['table-active', '']);

    modal.close();
    assert.equal(modal.appraisalGrid.grid, undefined, 'Closing clears the grid instance');
    modal.open('SOLD17', false);
    assert.equal(modal.historyRequests[1].options.stockKey, 'SOLD17');
    assert.ok(modal.appraisalControls.classes.has('d-none'));
    assert.equal(modal.posts.length, 2, 'Sold vehicles load price history without appraisal requests');

    const ungranted = setup(false);
    ungranted.open('GTX17');
    assert.equal(ungranted.historyRequests.length, 1);
    assert.equal(ungranted.posts.length, 0, 'A page without appraisal permission loads only price history');
    assert.equal(ungranted.reportRequests.length, 0);
    assert.equal(ungranted.quotaChecks.length, 0);
}

function testComparables() {
    const modal = setup();
    const older = { ...saved, id: 16, miles: 26000, appraisedAtUtc: '2026-11-10T12:00:00Z' };
    modal.open('GTX17');
    modal.posts[0].resolve({ appraisals: [saved, older] });
    const grid = modal.appraisalGrid.grid;
    const latest = modal.reportRequests[0];
    assert.deepEqual({ ...latest.options.data }, {
        stock: 'GTX17', vin, appraisalId: saved.id, savedOnly: true, __RequestVerificationToken: 'form-token'
    });
    assert.equal(modal.comparablesPanel.hidden, false);

    grid.onRowClick({ dataItem: grid.data[1] });
    assert.equal(latest.aborted, true);
    const previous = modal.reportRequests[1];
    assert.equal(previous.options.data.appraisalId, older.id);
    assert.equal(previous.options.data.savedOnly, true);
    const olderData = { comparables: { listings: [{ vin: 'Older listing' }] } };
    const olderReport = { data: olderData, request: { miles: older.miles, radius: 80 } };
    latest.resolve({ data: { comparables: { listings: [] } }, request: { miles: saved.miles, radius: 50 } });
    assert.equal(modal.renderedReports.length, 0, 'A superseded result cannot change the panel');
    previous.resolve(olderReport);
    assert.equal(modal.renderedReports[0].data, olderData);
    assert.deepEqual({ ...modal.renderedReports[0].scope }, { Vin: vin, Miles: older.miles, Radius: 80 });
    grid.onRowClick({ dataItem: grid.data[1] });
    assert.equal(modal.reportRequests.length, 2, 'Selecting the displayed appraisal keeps the existing grid');
    assert.equal(modal.renderedReports.length, 1);
    assert.equal(modal.posts.length, 1, 'Opening saved reports does not request a new appraisal');

    grid.onRowClick({ dataItem: grid.data[0] });
    modal.reportRequests[2].reject({}, 'error');
    assert.match(modal.comparablesStatus.textContent, /Unable to load/);
    grid.onRowClick({ dataItem: grid.data[0] });
    modal.reportRequests[3].resolve({ data: { comparables: { listings: [] }, recent_comparables: { listings: [] } } });
    assert.match(modal.comparablesStatus.textContent, /No comparable vehicles were saved/);
    grid.onRowClick({ dataItem: grid.data[0] });
    assert.equal(modal.reportRequests.length, 4, 'An empty historical report is also loaded');
    grid.onRowClick({ dataItem: grid.data[1] });
    const closing = modal.reportRequests[4];
    modal.close();
    assert.equal(closing.aborted, true);
    closing.resolve(olderReport);
    assert.equal(modal.renderedReports.length, 1, 'A closed dialog cannot display a result');
    assert.equal(modal.comparablesPanel.hidden, true);
}

testComparables();
testConfirmation().then(() => {
    console.log('PASS: Price History saved comparables, selected report scope, stale response handling, confirmation, and access limits.');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
