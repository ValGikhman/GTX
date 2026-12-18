const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../Scripts/roles.js'), 'utf8');
const view = fs.readFileSync(path.join(__dirname, '../Views/Roles/_Edit.cshtml'), 'utf8');
const ruleNames = Array.from(view.matchAll(/data-password-rule="([^"]+)"/g), match => match[1]);
assert.deepEqual(ruleNames, ['length', 'uppercase', 'lowercase', 'number', 'symbol', 'whitespace']);

// Small jQuery adapter for the actual form validator; no browser dependencies needed.
class Collection {
    constructor(items) { this.items = items; }
    each(callback) { this.items.forEach((item, index) => callback.call(item, index, item)); return this; }
    find(selector) {
        return new Collection(this.items.flatMap(item => {
            if (selector === '[data-password-rule]') return item.rules;
            if (selector === '#rolePasswordMatch') return [item.match];
            if (selector === 'i') return [item.icon];
            if (selector === '.password-rule-status') return item.status ? [item.status] : [];
            if (selector === '.password-match-message') return item.message ? [item.message] : [];
            throw Error('Unexpected selector: ' + selector);
        }));
    }
    toggleClass(names, enabled) {
        const classes = names.split(/\s+/);
        this.items.forEach(item => classes.forEach(name => {
            if (enabled) item.classes.add(name);
            else item.classes.delete(name);
        }));
        return this;
    }
    attr(name, value) { this.items.forEach(item => { item[name] = value; }); return this; }
    text(value) {
        if (value === undefined) return this.items.map(item => item.text).join('');
        this.items.forEach(item => { item.text = value; });
        return this;
    }
    data(name) { assert.equal(name, 'password-rule'); return this.items[0].rule; }
}
const $ = item => item instanceof Collection ? item : new Collection([item]);
const context = vm.createContext({ $ });
const start = source.indexOf('    function passwordPolicyResults(value)');
const end = source.indexOf('    $("#roleModalBody").on("input change"', start);
assert.ok(start >= 0 && end > start, 'Locate the actual password validator functions');
vm.runInContext(source.slice(start, end), context);

function indicator(rule) {
    const item = { rule, classes: new Set(['text-body-emphasis', 'bg-body-tertiary']), icon: {} };
    if (rule === 'match') item.message = { text: 'Waiting for confirmation' };
    else item.status = { text: 'Not checked: ' };
    return item;
}
function field(value) {
    return { value, validationMessage: '', setCustomValidity(message) { this.validationMessage = message; } };
}
function form(id = '123', password = '', confirmation = '') {
    return {
        elements: { Id: { value: id }, Password: field(password), ConfirmPassword: field(confirmation) },
        rules: ruleNames.map(indicator), match: indicator('match')
    };
}
function expectStatus(item, state) {
    const expected = {
        neutral: {
            classes: ['text-body-emphasis', 'bg-body-tertiary'],
            icon: 'bi-dash-circle', ruleText: 'Not checked: ', matchText: 'Waiting for confirmation'
        },
        pass: {
            classes: ['text-success-emphasis', 'bg-success-subtle'],
            icon: 'bi-check-circle-fill', ruleText: 'Met: ', matchText: 'Passwords match'
        },
        fail: {
            classes: ['text-danger-emphasis', 'bg-danger-subtle'],
            icon: 'bi-x-circle-fill', ruleText: 'Not met: ', matchText: 'Passwords do not match'
        }
    }[state];
    assert.deepEqual(item.classes, new Set(expected.classes));
    assert.equal(item.icon.class, 'bi me-1 ' + expected.icon);
    if (item.rule === 'match') assert.equal(item.message.text, expected.matchText);
    else assert.equal(item.status.text, expected.ruleText);
}
function allRulesPass(value) {
    return Object.values(context.passwordPolicyResults(value)).every(Boolean);
}
const valid = 'RolePassword42!';
assert.equal(valid.length, 15);
assert.ok(allRulesPass(valid));
assert.ok(allRulesPass('Aa7!xxxx'), '8 characters is the minimum');
assert.ok(allRulesPass('Aa7!' + 'x'.repeat(28)), '32 characters is the maximum');
assert.equal(allRulesPass('Aa7!xxx'), false, '7 characters is too short');
assert.equal(allRulesPass('Aa7!' + 'x'.repeat(29)), false, '33 characters is too long');
for (const [value, failedRule] of [
    ['rolepassword42!', 'uppercase'], ['ROLEPASSWORD42!', 'lowercase'],
    ['RolePasswordxx!', 'number'], ['RolePassword42x', 'symbol'],
    ['RolePassword42\u00e9', 'symbol']
]) {
    const test = form('123', value, value);
    context.validateRolePassword(test);
    test.rules.forEach(item => expectStatus(item, item.rule === failedRule ? 'fail' : 'pass'));
    assert.notEqual(test.elements.Password.validationMessage, '');
}
for (const whitespace of [' ', '\t', '\n', '\r', '\u0085', '\u00a0', '\u2003', '\u2028', '\ufeff']) {
    assert.equal(context.passwordPolicyResults('Role' + whitespace + 'Password42!').whitespace, false);
}
for (let codePoint = 33; codePoint <= 126; codePoint++) {
    if ((codePoint >= 48 && codePoint <= 57) || (codePoint >= 65 && codePoint <= 90) || (codePoint >= 97 && codePoint <= 122)) continue;
    assert.ok(allRulesPass('RolePassword42' + String.fromCharCode(codePoint)), 'ASCII punctuation qualifies');
}

const editing = form();
context.validateRolePassword(editing);
[...editing.rules, editing.match].forEach(item => expectStatus(item, 'neutral'));
assert.equal(editing.elements.Password.validationMessage, '');
assert.equal(editing.elements.ConfirmPassword.validationMessage, '');

const creating = form('0');
context.validateRolePassword(creating);
[...creating.rules, creating.match].forEach(item => expectStatus(item, 'neutral'));
assert.equal(creating.elements.Password.validationMessage, 'Password must meet every requirement below.');
assert.equal(creating.elements.ConfirmPassword.validationMessage, 'Passwords do not match.');

creating.elements.Password.value = valid;
context.validateRolePassword(creating);
creating.rules.forEach(item => expectStatus(item, 'pass'));
expectStatus(creating.match, 'neutral');
assert.equal(creating.elements.Password.validationMessage, '');
assert.equal(creating.elements.ConfirmPassword.validationMessage, 'Passwords do not match.');

editing.elements.Password.value = valid;
editing.elements.ConfirmPassword.value = valid;
context.validateRolePassword(editing);
[...editing.rules, editing.match].forEach(item => expectStatus(item, 'pass'));
assert.equal(editing.elements.Password.validationMessage, '');
assert.equal(editing.elements.ConfirmPassword.validationMessage, '');

editing.elements.Password.value = 'OtherPassword42!';
context.validateRolePassword(editing);
expectStatus(editing.match, 'fail');
assert.equal(editing.elements.Password.validationMessage, '');
assert.equal(editing.elements.ConfirmPassword.validationMessage, 'Passwords do not match.');
editing.elements.ConfirmPassword.value = 'otherPassword42!';
context.validateRolePassword(editing);
expectStatus(editing.match, 'fail');

editing.elements.Password.value = '';
context.validateRolePassword(editing);
editing.rules.forEach(item => expectStatus(item, 'neutral'));
expectStatus(editing.match, 'fail');
assert.notEqual(editing.elements.Password.validationMessage, '', 'Confirmation alone must not permit saving');
editing.elements.ConfirmPassword.value = '';
context.validateRolePassword(editing);
[...editing.rules, editing.match].forEach(item => expectStatus(item, 'neutral'));
assert.equal(editing.elements.Password.validationMessage, '');
assert.equal(editing.elements.ConfirmPassword.validationMessage, '');

context.validateRolePassword(null);
console.log('PASS: password rules, boundaries, symbols, whitespace, live status icons, confirmation and clearing unchanged edits.');
