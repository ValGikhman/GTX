const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {
    Chart: class {
        constructor(canvas, config) {
            this.canvas = canvas;
            this.config = config;
            this.data = config.data;
        }
    },
    getComputedStyle: () => ({ color: '#172033', getPropertyValue: () => '' })
};
const source = fs.readFileSync(path.join(__dirname, '../Scripts/inventory-history.js'), 'utf8');
vm.runInNewContext(source, { window });
const history = window.gtxInventoryHistory;
const options = {
    formatDateTime: value => {
        const msDate = /^\/Date\((\d+)\)\/$/.exec(value);
        return new Date(msDate ? Number(msDate[1]) : value).toISOString().slice(0, 10);
    }
};

function entry(status, date, changes = []) {
    return { StatusText: status, DateCreated: `/Date(${Date.parse(date)})/`, HasPreviousState: true, Changes: changes };
}

function change(field, previous, current) {
    return { Field: field, PreviousValue: previous, CurrentValue: current };
}

function chartData(rows, appraisals) {
    return JSON.parse(JSON.stringify(history.buildPriceHistory(rows, options, appraisals)));
}

const rows = [
    entry('Updated', '2026-11-28T15:00:00Z', [change('Internet price', '22500', '')]),
    entry('Updated', '2026-11-28T15:00:00Z', [change('Retail price', '$24,000', '23500')]),
    entry('Updated', '2026-11-22T15:00:00Z', [change('Retail price', '25000', '24000'), change('Internet price', '23000', '22500')]),
    entry('Added', '2026-11-21T15:00:00Z')
];

const panel = history.renderPanel('TEST1', rows);
assert.equal((panel.match(/class="table inventory-dashboard-history-table w-100"/g) || []).length, 1);
assert.match(panel, /data-history-change-target/);
assert.match(panel, /inventory-dashboard-history-change-row d-none"><td colspan="4">/);
assert.match(panel, /Previous<\/th><th scope="col">Current/);
assert.doesNotMatch(panel, /Price History|<canvas/);
const chart = chartData(rows);
assert.deepEqual(chart.labels, ['Before 2026-11-22', '2026-11-22', '2026-11-28', '2026-11-28']);
assert.equal(chart.tickLabels[0], 'Before');
assert.deepEqual(chart.datasets, [
    { label: 'Retail price', data: [25000, 24000, 23500, 23500] },
    { label: 'Internet price', data: [23000, 22500, 22500, null] }
]);

const reusedStock = [
    ...rows,
    entry('Sold', '2026-11-20T15:00:00Z'),
    entry('Updated', '2026-11-15T15:00:00Z', [change('Retail price', '15000', '14000')])
];
assert.deepEqual(chartData(reusedStock).datasets[0].data,
    [15000, 14000, null, 25000, 24000, 23500, 23500]);

const mileageUpdate = [entry('Updated', '2026-11-28T15:00:00Z', [change('Mileage', '10000', '10100')])];
assert.equal(history.buildPriceHistory(mileageUpdate), null);
assert.equal(history.buildPriceHistory([rows[3]]), null);

const rendered = history.renderPriceHistoryChart({}, chart);
assert.equal(rendered.config.type, 'line');
assert.ok(rendered.config.data.datasets.every(series => series.stepped === false));
assert.equal(rendered.config.options.plugins.legend.align, 'end');
assert.equal(rendered.config.options.scales.y.ticks.callback(25000), '$25,000');

const canvas = {
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; }
};
const appraisals = [
    { id: 3, appraisedAtUtc: '2026-11-29T15:00:00Z', estimatedPrice: 23500, suggestedPrice: 22000 },
    { id: 2, appraisedAtUtc: '2026-11-25T15:00:00Z', estimatedPrice: 23800, suggestedPrice: 22400 },
    { id: 1, appraisedAtUtc: '2026-11-16T15:00:00Z', estimatedPrice: 14300, suggestedPrice: 14100 }
];
const comparison = history.renderPriceHistoryChart(canvas, chartData(reusedStock, appraisals));
assert.deepEqual(comparison.data.labels,
    ['Before 2026-11-15', '2026-11-15', '', 'Before 2026-11-22', '2026-11-22', '2026-11-25', '2026-11-28', '2026-11-28', '2026-11-29']);
assert.deepEqual(comparison.data.datasets[0].data, [15000, 14000, null, 25000, 24000, 24000, 23500, 23500, 23500]);
assert.deepEqual(comparison.data.datasets[1].data, [null, null, null, 23000, 22500, 22500, 22500, null, null]);
assert.equal(comparison.data.datasets[2].label, 'Latest appraisal');
assert.equal(comparison.data.datasets[2].borderColor, '#dc3545');
assert.equal(comparison.data.datasets[2].borderDash, undefined);
assert.equal(canvas.attributes['aria-description'], 'Latest appraisal: $22,000');
assert.deepEqual(comparison.data.datasets[2].data, [null, null, null, 22000, 22000, 22000, 22000, 22000, 22000]);
assert.equal(comparison.data.datasets[3].label, 'Appraisal history');
assert.deepEqual(comparison.data.datasets[3].data, [null, null, null, null, null, 22400, null, null, 22000]);
assert.equal(comparison.data.datasets[3].spanGaps, true);

const appraisalOnly = chartData([], appraisals.slice(0, 2));
assert.deepEqual(appraisalOnly.labels, ['2026-11-25', '2026-11-29']);
assert.deepEqual(appraisalOnly.datasets.map(series => [series.label, series.data]), [
    ['Latest appraisal', [22000, 22000]], ['Appraisal history', [22400, 22000]]
]);

const singlePoint = chartData([], appraisals.slice(0, 1));
assert.deepEqual(singlePoint.datasets[0].pointRadius, [4]);

const newVehicle = [entry('Added', '2026-11-29T12:00:00Z'), ...rows];
const newVehicleChart = chartData(newVehicle, appraisals);
assert.deepEqual(newVehicleChart.labels.slice(-2), ['', '2026-11-29']);
assert.deepEqual(newVehicleChart.datasets[2].data, [null, null, null, null, null, 22000]);

console.log('PASS: Price History chart, saved appraisal dates and trend, same-day updates, missing prices, stock reuse, and expanded history scope.');
