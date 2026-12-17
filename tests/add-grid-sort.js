const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../Scripts/addTools/addGrid.js'), 'utf8');
const context = { jQuery: { fn: {} }, window: {} };
vm.runInNewContext(source.replace('}(jQuery));', 'globalThis.GridForTest = AddGrid; }(jQuery));'), context);

const price = makeIndicator('Price');
const miles = makeIndicator('Miles');
const grid = Object.create(context.GridForTest.prototype);
grid._opts = { defaultSort: [{ field: 'Price', dir: 'asc' }] };
grid._sortState = [];
grid._selectedRows = new Set();
grid._headerRow = { querySelectorAll: () => [price, miles] };
grid._tbody = {};
grid._renderBody = () => {};
grid._trigger = () => {};

function makeIndicator(field) {
    const icon = { className: '' };
    return { dataset: { field }, hidden: true, querySelector: () => icon };
}

function assertIndicator(indicator, direction) {
    assert.equal(indicator.hidden, !direction);
    assert.equal(indicator.querySelector('i').className, direction ? `bi bi-arrow-${direction} pg-sort-on` : '');
}

grid._updateSortIcons();
assertIndicator(price, null);
assertIndicator(miles, null);

grid.setData([]);
assertIndicator(price, 'up');
assertIndicator(miles, null);

grid._toggleSort('Miles');
assertIndicator(price, null);
assertIndicator(miles, 'up');

grid._toggleSort('Miles');
assertIndicator(miles, 'down');
grid._page = 3;
grid.setData([], { preserveState: true });
assertIndicator(miles, 'down');
assert.equal(grid._page, 3);
grid.setData([], { preserveState: true, resetPage: true });
assertIndicator(miles, 'down');
assert.equal(grid._page, 1);

grid._toggleSort('Miles');
assertIndicator(miles, null);
grid._toggleSort('Miles');
grid.setData([]);
assertIndicator(price, 'up');
assertIndicator(miles, null);

grid.clearSort();
assertIndicator(price, null);
assertIndicator(miles, null);

console.log('PASS: AddGrid hides unsorted icons, shows active arrows, and keeps them in sync with data and sort resets.');
