const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function source(file) {
    return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}

function initializeGrid(showLocationTotals) {
    let options;
    const grid = {
        length: 1,
        data: () => options,
        addGrid(value) { options = value; }
    };
    const jquery = () => grid;
    jquery.fn = { addGrid: grid.addGrid };
    const window = {};
    vm.runInNewContext(source('Scripts/inventory-dashboard-grid.js'), { jQuery: jquery, window });
    assert.ok(window.inventoryDashboardAddGrid.initialize([], { showLocationTotals }));
    return options;
}

for (const showLocationTotals of [true, false, undefined]) {
    const options = initializeGrid(showLocationTotals);
    const location = options.columns.find(column => column.field === 'Location');
    const priceHistory = options.columns.find(column => column.field === 'PriceHistory');
    const attributes = options.rowAttributes({ LocationFilter: 'TEST-LOCATION', Stock: '123' });
    assert.ok(location, 'The location column remains available without the totals grant');
    assert.equal(location.title, 'GTX');
    assert.equal(location.sortField, 'LocationSort');
    assert.equal(location.template, '#dashboard-add-grid-location-template');
    assert.equal(location.filterField, 'LocationFilter');
    assert.equal(location.filterable, true);
    assert.equal(location.searchable, showLocationTotals === true);
    assert.equal(priceHistory.title, '$');
    assert.equal(priceHistory.template, '#dashboard-add-grid-price-history-template');
    assert.ok(priceHistory.cellClass.split(' ').includes('pg-action-cell'));
    assert.equal(priceHistory.sortable, false);
    assert.equal(priceHistory.filterable, false);
    assert.equal(priceHistory.searchable, false);
    assert.equal(options.showRecordCount({}), true);
    assert.equal(options.showRecordCount({ Status: ['Active'] }), true);
    assert.equal(options.showRecordCount({ Location: ['TEST-LOCATION'] }), showLocationTotals === true);
    assert.equal(options.groupable, false);
    assert.equal(Object.hasOwn(attributes, 'data-location-code'), showLocationTotals === true);
    assert.equal(attributes['data-stock'], '123');
    if (showLocationTotals) {
        assert.equal(attributes['data-location-code'], 'TEST-LOCATION');
    }
}

const view = source('Views/InventoryManagement/Dashboard.cshtml');
const start = view.indexOf('function getDashboardVehicleSearchObject(');
const end = view.indexOf('function isDashboardVehicleCurrent(', start);
assert.ok(start >= 0 && end > start, 'Locate the dashboard search functions');
// Razor writes each escaped pair of @ characters as a single @.
const searchFunctions = view.slice(start, end).replace(/@@/g, '@');
const rowStart = view.indexOf('function buildDashboardGridRow(');
const rowEnd = view.indexOf('function renderStatusGrid(', rowStart);
assert.ok(rowStart >= 0 && rowEnd > rowStart, 'Locate the grid row builder');
const buildRow = view.slice(rowStart, rowEnd);
const vehicle = { Stock: '123', Make: 'Honda', LocationCode: 'TEST-LOCATION', HistoryStatuses: [] };

for (const showLocationTotals of [true, false]) {
    const window = {};
    const context = vm.createContext({
        window, showLocationTotals,
        normalizeDashboardVehicle: value => value,
        normalizeLocationFilterCode: value => value,
        formatDate: () => '',
        normalizeDashboardSearchText: value => value.replace(/\s+/g, ' ').trim().toUpperCase(),
        getVehicleStatusCodes: () => [],
        locationBadgeInfo: value => ({ label: value, toneClass: 'test-badge' }),
        normalizeStockKey: value => value,
        dashboardHistoryRowId: () => 'history-123',
        expandedDashboardStocks: {},
        formatNumber: String,
        getDashboardDaysToneClass: () => '',
        getDashboardDaysIconClass: () => '',
        asNumber: () => 0,
        updatedStatusCode: 3,
        dashboardStatusDotInfo: () => ({ label: 'Updated' }),
        escapeDashboardHtml: value => String(value ?? ''),
        renderDashboardStatusDots: () => '',
        renderDashboardHistoryPanel: () => ''
    });
    vm.runInContext(source('Scripts/inventory-search.js'), context);
    vm.runInContext(searchFunctions, context);
    vm.runInContext(buildRow, context);
    const row = context.buildDashboardGridRow(vehicle, 0);
    assert.equal(row.Location, 'TEST-LOCATION');
    assert.equal(row.LocationFilter, 'TEST-LOCATION');
    assert.equal(row.LocationSort, 'test-location');
    assert.match(row.LocationHtml, />TEST-LOCATION<\/span>$/);
    assert.equal(row.PriceHistoryHtml, '');
    const updated = context.buildDashboardGridRow({ ...vehicle, HistoryStatuses: [3] }, 0);
    assert.match(updated.PriceHistoryHtml, /aria-controls="majordomePriceHistoryModal"/);
    assert.match(updated.PriceHistoryHtml, /aria-label="View price history for stock 123"/);
    assert.match(updated.PriceHistoryHtml, /<i class="bi bi-graph-up" aria-hidden="true"><\/i>\s*<\/button>$/);
    const text = context.getDashboardVehicleSearchText(vehicle);
    const tokens = context.getDashboardVehicleTokenSearchText(vehicle);
    assert.ok(window.gtxInventorySearch.matches(text, 'Honda', tokens));
    assert.equal(window.gtxInventorySearch.matches(text, 'TEST-LOCATION', tokens), showLocationTotals);
    assert.equal(window.gtxInventorySearch.matches(text, '@@OW', tokens), showLocationTotals);
    window.gtxInventorySearch = null;
    assert.equal(context.getDashboardVehicleSearchText(vehicle).includes('TEST-LOCATION'), showLocationTotals);
    assert.equal(context.getDashboardVehicleTokenSearchText(vehicle).includes('TEST-LOCATION'), showLocationTotals);
}

const loadStart = view.indexOf('function loadDashboard(days, forceRefresh)');
const loadEnd = view.indexOf('function bindDashboardPicker(', loadStart);
assert.ok(loadStart >= 0 && loadEnd > loadStart, 'Locate the Dashboard period loader');
const loadDashboard = view.slice(loadStart, loadEnd);

for (const initialGrant of [true, false]) {
    for (const updatedGrant of [true, false, undefined]) {
        let onSuccess;
        const actions = [];
        const request = {
            done(handler) { onSuccess = handler; return this; },
            fail() { return this; },
            always() { return this; }
        };
        const context = vm.createContext({
            $: { get: () => request },
            window: { location: { reload: () => actions.push('reload') } },
            showLocationTotals: initialGrant,
            dashboardRequest: null,
            dashboardRoot: () => '/',
            setDashboardBusy: () => {},
            valueOf: (value, key, fallback) => value[key] ?? fallback,
            cacheDashboard: () => actions.push('cache'),
            renderDashboard: () => actions.push('render')
        });
        vm.runInContext(loadDashboard, context);
        context.loadDashboard(30, true);
        onSuccess({ success: true, showLocationTotals: updatedGrant, dashboard: {} });
        assert.deepEqual(actions, updatedGrant !== undefined && updatedGrant !== initialGrant
            ? ['reload']
            : ['cache', 'render']);
    }
}

function initializePeriodDashboard(showLocationTotals, dashboards) {
    const scriptStart = view.indexOf('(function ($) {');
    const readyStart = view.indexOf('$(function () {', scriptStart);
    assert.ok(scriptStart >= 0 && readyStart > scriptStart, 'Locate the Dashboard script before its event bindings');
    const script = view.slice(scriptStart, readyStart)
        .replace('@(showDashboardLocationTotals ? "true" : "false")', String(showLocationTotals))
        .replace(/@@/g, '@');

    const charts = {};
    const grid = { rows: [] };
    const textBySelector = {};
    const element = { children: () => [] };
    for (const method of ['addClass', 'append', 'appendTo', 'attr', 'css', 'empty', 'prop', 'toggleClass']) {
        element[method] = function () { return this; };
    }
    const context = vm.createContext({
        captureChart(canvasId, keys, values) {
            charts[canvasId] = Object.fromEntries(Array.from(keys, (key, index) => [key, values[index]]));
        },
        document: { getElementById: () => ({ textContent: JSON.stringify(dashboards) }) },
        jQuery: selector => ({
            ...element,
            text(value) { textBySelector[selector] = value; return this; }
        }),
        window: {
            inventoryDashboardAddGrid: {
                initialize(rows) { grid.rows = Array.from(rows); return true; }
            }
        }
    });
    const dashboard = vm.runInContext(`${script}
        renderDashboardDoughnutChart = function (chart, selector, canvasId, labels, values, colors, keys) {
            captureChart(canvasId, keys, values);
        };
        renderStatusTrend = function () {};
        buildDashboardGridRow = function (vehicle) { return vehicle.Stock; };
        return {
            loadDashboard,
            setActiveLocation,
            setActiveStatus,
            setActiveTimeTerm,
            selectedFilters: () => [activeLocationCode, activeTimeTermKey]
        };
    })(jQuery);`, context);

    return { dashboard, charts, grid, textBySelector };
}

const recentAddition = {
    Stock: 'recent', LocationCode: ' g ', DaysInInventory: 4, Status: 1, IsCurrent: true,
    StatusEvents: [{ Status: 1, DateKey: '2026-11-29' }, { Status: 3, DateKey: '2026-12-02' }]
};
const recentUpdate = {
    Stock: 'updated', LocationCode: 'G', DaysInInventory: 380, Status: 0, IsCurrent: true,
    StatusEvents: [{ Status: 3, DateKey: '2026-11-30' }]
};
const olderVehicle = { Stock: 'older', LocationCode: 'T', DaysInInventory: 110, IsCurrent: true };
const skippedEvent = { Status: 0, DateKey: '2026-12-02' };
const skippedVehicle = {
    Stock: 'skipped', LocationCode: 'T', DaysInInventory: 110, Status: 0, IsCurrent: true,
    StatusEvents: [skippedEvent]
};
const unagedVehicle = { Stock: 'unaged', LocationCode: 'G', Status: 0, IsCurrent: true };
const soldVehicle = {
    Stock: 'sold', LocationCode: 'T', DaysInInventory: 110, Status: 2, IsCurrent: false,
    StatusEvents: [{ Status: 2, DateKey: '2026-12-01' }]
};
const periodDashboards = Object.fromEntries([7, 90].map(days => [days, {
    Days: days,
    PeriodStartDateKey: days === 7 ? '2026-11-26' : '2026-09-04',
    PeriodEndDateKey: '2026-12-03',
    StatusCounts: [{ Status: 0, VehicleCount: days === 7 ? 4 : 3 }, { Status: 1, VehicleCount: days === 7 ? 1 : 2 }],
    RemovedCount: 1,
    LocationCounts: [{ LocationCode: 'T', VehicleCount: 2 }, { LocationCode: 'G', VehicleCount: 3 }],
    Vehicles: [recentAddition, recentUpdate, {
        ...olderVehicle,
        Status: days === 7 ? 0 : 1,
        StatusEvents: days === 7 ? [skippedEvent] : [{ Status: 1, DateKey: '2026-10-02' }, skippedEvent]
    }, skippedVehicle, unagedVehicle, soldVehicle]
}]));
const expectedTimeTerms = { 'under-90': 1, '90-181': 2, '182-364': 0, '365-plus': 1 };

for (const showLocationTotals of [true, false]) {
    const { dashboard, charts, grid, textBySelector } = initializePeriodDashboard(showLocationTotals, periodDashboards);
    function assertCenters({ location = ['5', 'In stock'], timeTerms = ['5', 'In stock'] } = {}) {
        assert.deepEqual([
            textBySelector['#inventoryDashboardLocationTotal'],
            textBySelector['#inventoryDashboardLocationCenterLabel']
        ], showLocationTotals ? location : [undefined, undefined]);
        assert.deepEqual([
            textBySelector['#inventoryDashboardTimeTermsTotal'],
            textBySelector['#inventoryDashboardTimeTermsCenterLabel']
        ], timeTerms);
    }

    dashboard.loadDashboard('90');
    assertCenters();
    assert.equal(textBySelector['#inventoryDashboardStatusTotal'], '5');
    assert.deepEqual(charts.inventoryDashboardStatusCanvas, { 0: 3, 1: 2, 2: 1 });
    if (showLocationTotals) {
        assert.deepEqual(charts.inventoryDashboardLocationCanvas, { G: 3, T: 2 });
        dashboard.setActiveLocation(' t ');
        assert.deepEqual(grid.rows, ['older', 'skipped']);
        assertCenters({ location: ['2', 'T'] });
    } else {
        assert.equal(charts.inventoryDashboardLocationCanvas, undefined);
    }
    assert.deepEqual(charts.inventoryDashboardTimeTermsCanvas, expectedTimeTerms);
    dashboard.setActiveTimeTerm('90-181');
    assert.deepEqual(grid.rows, ['older', 'skipped']);
    assertCenters({ location: ['2', 'T'], timeTerms: ['2', '90-181 days'] });

    dashboard.loadDashboard('7');
    assertCenters({ location: ['2', 'T'], timeTerms: ['2', '90-181 days'] });
    assert.deepEqual(charts.inventoryDashboardStatusCanvas, { 0: 4, 1: 1, 2: 1 });
    assert.deepEqual(charts.inventoryDashboardLocationCanvas, showLocationTotals ? { G: 3, T: 2 } : undefined);
    assert.deepEqual(charts.inventoryDashboardTimeTermsCanvas, expectedTimeTerms);
    assert.deepEqual(Array.from(dashboard.selectedFilters()), [showLocationTotals ? 'T' : null, '90-181']);
    assert.deepEqual(grid.rows, ['older', 'skipped']);
    if (showLocationTotals) {
        dashboard.setActiveLocation('T');
    }
    dashboard.setActiveTimeTerm('90-181');
    assertCenters();
    assert.deepEqual(grid.rows, ['recent', 'updated', 'older', 'skipped', 'unaged']);

    dashboard.setActiveTimeTerm('365-plus');
    assertCenters({ timeTerms: ['1', '365+ days'] });
    if (showLocationTotals) {
        dashboard.setActiveLocation('g');
        assert.deepEqual(grid.rows, ['updated']);
        assertCenters({ location: ['3', 'G'], timeTerms: ['1', '365+ days'] });
        dashboard.setActiveLocation('G');
        assertCenters({ timeTerms: ['1', '365+ days'] });
    }
    dashboard.setActiveTimeTerm('365-plus');
    assertCenters();

    dashboard.setActiveStatus(2);
    assert.equal(textBySelector['#inventoryDashboardStatusTotal'], '1');
    assertCenters();
}

console.log('PASS: Dashboard location permissions, all-stock location and time term totals, and chart filters.');
