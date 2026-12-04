// Run with node tests/blog-media-preview.js; no media or network requests are made.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const editSource = fs.readFileSync(path.join(__dirname, '../Views/Shared/_BlogPostEdit.cshtml'), 'utf8');
const modalSource = fs.readFileSync(path.join(__dirname, '../Views/Shared/_BlogPostModal.cshtml'), 'utf8');
const previewStart = editSource.indexOf("        $form.triggerHandler('blog:dispose');");
const previewEnd = editSource.lastIndexOf('        syncContent();');
assert.ok(previewStart >= 0 && previewEnd > previewStart);
const previewCode = editSource.slice(previewStart, previewEnd);
const destroyStart = modalSource.indexOf('    function destroyBlogEditors()');
const destroyEnd = modalSource.indexOf('    function openModal(', destroyStart);
assert.ok(destroyStart >= 0 && destroyEnd > destroyStart);

class Node {
    constructor(value = '') {
        this.value = value;
        this.attributes = {};
        this.style = { setProperty(name, value) { this[name] = value; } };
        this.handlers = new Map();
        this.pauses = 0;
        this.loads = 0;
        this.srcWrites = 0;
    }
    get src() { return this.attributes.src; }
    set src(value) { this.attributes.src = value; this.srcWrites++; }
    get href() { return this.attributes.href; }
    set href(value) { this.attributes.href = value; }
    get type() { return this.attributes.type; }
    set type(value) { this.attributes.type = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    pause() { this.pauses++; }
    load() { this.loads++; }
}

function load(initialValue) {
    const input = new Node(initialValue);
    const image = new Node();
    const video = new Node();
    const source = new Node();
    const directMedia = new Node();
    const embeddedPreview = new Node();
    const embeddedFrame = new Node();
    const embeddedLink = new Node();
    const embeddedRatio = new Node();
    embeddedPreview.style.display = 'none';
    const form = new Node();
    const modal = new Node();
    const modalBody = new Node();
    const editorField = new Node();
    editorField.editor = {};
    const timers = new Map();
    let nextTimer = 0;
    function wrap(node) {
        return {
            get() { return node; },
            val(value) { if (arguments.length) { node.value = value; return this; } return node.value; },
            on(events, handler) { events.split(/\s+/).forEach(event => node.handlers.set(event, handler)); return this; },
            off(event) {
                for (const key of node.handlers.keys()) {
                    if (key === event || (event.startsWith('.') && key.endsWith(event))) node.handlers.delete(key);
                }
                return this;
            },
            triggerHandler(event) {
                for (const [key, callback] of [...node.handlers]) {
                    if (key === event || key.startsWith(event + '.')) callback.call(node);
                }
                return this;
            },
            each(callback) { callback.call(node); return this; },
            data(key) { assert.equal(key, 'add-edit'); return node.editor; },
            addEdit(command) { assert.equal(command, 'destroy'); node.editor = null; return this; },
            empty() { node.emptied = true; return this; },
            find(selector) {
                const found = {
                    '#MediaUrl': input,
                    '#imagePreview': image,
                    '#videoPreview': video,
                    '[data-blog-video-source]': source,
                    '#directMediaPreview': directMedia,
                    '#embeddedVideoPreview': embeddedPreview,
                    '#embeddedVideoFrame': embeddedFrame,
                    '#embeddedVideoLink': embeddedLink,
                    '#embeddedVideoRatio': embeddedRatio
                }[selector];
                assert.ok(found, 'Recognize form-scoped preview element: ' + selector);
                return wrap(found);
            }
        };
    }
    const $ = value => {
        if (value instanceof Node) return wrap(value);
        const found = {
            '#blogModalBody form[data-blog-ajax="true"]': form,
            '#blogModalBody textarea': editorField,
            '#blogModal': modal,
            '#blogModalBody': modalBody
        }[value];
        assert.ok(found, 'Recognize modal cleanup selector: ' + value);
        return wrap(found);
    };
    const context = vm.createContext({ $, $form: wrap(form), URL, window: {
        location: { href: 'https://gtx.example/Blogs/Index' },
        setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); }
    } });
    function initialize() {
        vm.runInContext('(function () {\n' + previewCode
            + '\nthis.previewApi = { describePreview, renderPreviewFromInputValue, disposeMediaPreview };\n}).call(this);', context);
    }
    initialize();
    vm.runInContext(modalSource.slice(destroyStart, destroyEnd), context);
    return {
        context, input, image, video, source, directMedia, embeddedPreview, embeddedFrame, embeddedLink, embeddedRatio,
        form, modal, modalBody, timers, initialize,
        render(value) { context.previewApi.renderPreviewFromInputValue(value); },
        type(value) { input.value = value; wrap(input).triggerHandler('input'); },
        fire(node, event) { wrap(node).triggerHandler(event); },
        flush() { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } }
    };
}

function assertEmbedCleared(preview, message) {
    assert.equal(preview.embeddedFrame.src, undefined, message);
    assert.equal(preview.embeddedLink.href, undefined, message);
    assert.equal(preview.embeddedPreview.style.display, 'none', message);
    assert.equal(preview.directMedia.style.display, '', message);
}

const signed = 'https://cdn.example/Clip.MP4?token=a%2Fb&expires=123#t=2';
const preview = load(signed);
assert.equal(preview.source.src, signed, 'Video URLs remain exactly as entered, including signatures and fragments');
assert.equal(preview.source.type, 'video/mp4');
assert.equal(preview.video.style.display, '');
assert.equal(preview.image.style.display, 'none');
const beforeRepeat = preview.video.loads;
preview.render(signed);
assert.equal(preview.video.loads, beforeRepeat, 'Repeated events for the same URL keep playback intact');

for (const [extension, type] of [['m4v', 'video/mp4'], ['webm', 'video/webm'], ['ogv', 'video/ogg']]) {
    const loadsBeforeSwitch = preview.video.loads;
    preview.render('https://cdn.example/car.' + extension + '?v=1#preview');
    assert.equal(preview.video.loads, loadsBeforeSwitch + 1, 'Switching videos performs one reload');
    assert.equal(preview.source.type, type);
    assert.equal(preview.image.style.display, 'none');
    assert.equal(preview.video.style.display, '');
}

const beforeImage = preview.video.pauses;
const imageUrl = 'https://cdn.example/Photo.JpG?signature=keep%2Bthis#photo';
preview.render(imageUrl);
assert.ok(preview.video.pauses > beforeImage, 'Switching to an image pauses video playback');
assert.equal(preview.source.src, undefined);
assert.equal(preview.source.type, undefined);
assert.equal(preview.video.style.display, 'none');
assert.equal(preview.image.src, imageUrl, 'Image URLs also keep existing query strings intact');
assert.equal(preview.image.style.display, '');
for (const extension of ['jpeg', 'png', 'gif', 'webp', 'bmp', 'svg']) {
    preview.render('/images/car.' + extension);
    assert.equal(preview.image.src, '/images/car.' + extension, 'Legacy image extensions remain supported');
}
preview.render('/videos/car.WEBM?token=1');
assert.equal(preview.source.type, 'video/webm', 'Root-relative media URLs work like server-rendered media');

const reelUrl = 'https://www.instagram.com/reel/DgLSZ26hmKF/';
const reelShareUrl = reelUrl + '?utm_source=ig_web_copy_link&jplx=MzRlODBiNWFlZA==&avpt=MzRlODBiNWFlZA==';
preview.type(reelShareUrl);
preview.flush();
assert.equal(preview.input.value, reelShareUrl, 'The pasted URL remains available for saving');
assert.equal(preview.embeddedFrame.src, reelUrl + 'embed/', 'A shared Reel loads the canonical Instagram player');
assert.equal(preview.embeddedLink.href, reelUrl, 'The fallback opens the original Reel');
assert.equal(preview.embeddedPreview.style.display, '');
assert.equal(preview.directMedia.style.display, 'none');
const beforeTrackingChange = preview.embeddedFrame.srcWrites;
preview.render(reelUrl + '?another_tracking_code=1#preview');
assert.equal(preview.embeddedFrame.srcWrites, beforeTrackingChange, 'Tracking changes do not reload the Reel');
assert.equal(preview.image.style.display, 'none');
assert.equal(preview.video.style.display, 'none');
assert.equal(preview.source.src, undefined, 'Switching to a Reel unloads the direct video');
preview.render(' http://Instagram.com:80/reel/AbC_12-xy#preview ');
assert.equal(preview.embeddedFrame.src, 'https://www.instagram.com/reel/AbC_12-xy/embed/');

const shortId = 'SP6Jyl0sI8Y';
const shortUrl = 'https://www.youtube.com/shorts/' + shortId;
const shortShareUrl = 'https://youtube.com/shorts/' + shortId + '?si=n7rG4Xh8GY-5VoUf';
const shortEmbedUrl = 'https://www.youtube-nocookie.com/embed/' + shortId + '?playsinline=1';
preview.type(shortShareUrl);
preview.flush();
assert.equal(preview.input.value, shortShareUrl, 'The shared Short URL remains available for saving');
assert.equal(preview.embeddedFrame.src, shortEmbedUrl, 'A shared Short loads the YouTube player');
assert.equal(preview.embeddedFrame.title, 'YouTube Short preview');
assert.equal(preview.embeddedLink.href, shortUrl, 'The fallback opens the Short on YouTube');
assert.equal(preview.embeddedLink.textContent, 'Open on YouTube');
assert.equal(preview.embeddedRatio.style['--bs-aspect-ratio'], 'calc(100% * 16 / 9)', 'Shorts use a portrait player');
assert.equal(preview.embeddedPreview.style.display, '');
assert.equal(preview.directMedia.style.display, 'none');
const shortBeforeTrackingChange = preview.embeddedFrame.srcWrites;
preview.render(' http://m.YouTube.com:80/shorts/' + shortId + '/?si=tracking#preview ');
assert.equal(preview.embeddedFrame.srcWrites, shortBeforeTrackingChange, 'Tracking and host variants do not reload the Short');

preview.render(reelShareUrl);
assert.equal(preview.embeddedFrame.src, reelUrl + 'embed/', 'Switching providers resets the player source');
assert.equal(preview.embeddedFrame.title, 'Instagram Reel preview');
assert.equal(preview.embeddedLink.href, reelUrl);
assert.equal(preview.embeddedLink.textContent, 'Open on Instagram');
assert.equal(preview.embeddedRatio.style['--bs-aspect-ratio'], 'calc(125% + 12rem)');

preview.render(imageUrl);
assertEmbedCleared(preview, 'Switching to an image unloads the embed and clears its link');
assert.equal(preview.image.src, imageUrl);

for (const invalid of ['', ' ', 'not a url', 'https://', 'javascript:alert(1).mp4', 'data:video/mp4;base64,123',
    'ftp://cdn.example/car.mp4', '//cdn.example/car.mp4', '/\\cdn.example/car.mp4', 'https://youtube.com/watch?v=123',
    'https://cdn.example/file.mov', 'https://cdn.example/file.constructor', 'https://cdn.example/car.mp%34',
    'https://instagram.com.example.com/reel/DgLSZ26hmKF/', 'https://malicious.instagram.com/reel/DgLSZ26hmKF/',
    'https://user@www.instagram.com/reel/DgLSZ26hmKF/', 'https://www.instagram.com:444/reel/DgLSZ26hmKF/',
    'https://www.instagram.com/Reel/DgLSZ26hmKF/', reelUrl + 'embed/', 'https://www.instagram.com/reel/DgLSZ26hmKF%2Fextra/',
    '/reel/DgLSZ26hmKF/', '//www.instagram.com/reel/DgLSZ26hmKF/', 'ftp://www.instagram.com/reel/DgLSZ26hmKF/',
    'https://www.youtube.com.example.com/shorts/' + shortId, 'https://unknown.youtube.com/shorts/' + shortId,
    'https://youtu.be/shorts/' + shortId, 'https://www.youtube.com:444/shorts/' + shortId,
    'https://user@www.youtube.com/shorts/' + shortId, 'ftp://www.youtube.com/shorts/' + shortId,
    '//www.youtube.com/shorts/' + shortId, '/shorts/' + shortId, 'https://www.youtube.com/Shorts/' + shortId,
    shortUrl + '/extra', 'https://www.youtube.com/shorts/AbC123_-xY', 'https://www.youtube.com/shorts/AbC123_-xYzz',
    'https://www.youtube.com/shorts/AbC123!_xYz']) {
    preview.render(invalid);
    assert.equal(preview.image.src, undefined, 'Invalid/unsupported input hides images: ' + invalid);
    assert.equal(preview.source.src, undefined, 'Invalid/unsupported input clears video resources: ' + invalid);
    assert.equal(preview.video.style.display, 'none');
    assertEmbedCleared(preview, 'Invalid/unsupported input clears embedded preview: ' + invalid);
}
preview.render(signed);
const loadsBeforeError = preview.video.loads;
preview.source.onerror({ type: 'error' });
assert.equal(preview.source.src, undefined, 'Failed video sources are cleared');
assert.equal(preview.video.loads, loadsBeforeError + 1, 'Source errors still reset the video element');
preview.render(imageUrl);
preview.image.onerror();
assert.equal(preview.image.src, undefined, 'Failed image previews are cleared');

preview.type('https://cdn.example/first.mp4');
preview.type('https://cdn.example/last.mp4?signature=final');
assert.equal(preview.timers.size, 1, 'Typing debounces metadata requests');
preview.flush();
assert.equal(preview.source.src, 'https://cdn.example/last.mp4?signature=final');
preview.type('https://cdn.example/pending.webm');
const beforeClose = preview.video.pauses;
preview.fire(preview.modal, 'hide.bs.modal');
assert.ok(preview.video.pauses > beforeClose, 'Closing the modal stops playback immediately');
assert.equal(preview.source.src, undefined);
assert.equal(preview.timers.size, 0, 'Closing cancels pending preview work');
assert.equal(preview.input.handlers.size, 0, 'Disposed forms do not retain input handlers');
preview.flush();
assert.equal(preview.source.src, undefined, 'A disposed form cannot restart playback');
preview.fire(preview.modal, 'hidden.bs.modal');
assert.equal(preview.modalBody.emptied, true);

const reelEditor = load(reelShareUrl);
assert.equal(reelEditor.embeddedFrame.src, reelUrl + 'embed/', 'Editing an existing post previews its Reel');
reelEditor.type('https://www.instagram.com/reel/Other_Reel/');
reelEditor.fire(reelEditor.modal, 'hide.bs.modal');
assertEmbedCleared(reelEditor, 'Closing the modal unloads the Reel');
assert.equal(reelEditor.timers.size, 0, 'Closing cancels a pending Reel preview');
reelEditor.flush();
assertEmbedCleared(reelEditor, 'A disposed form cannot restart the Reel');

const shortEditor = load(shortShareUrl);
assert.equal(shortEditor.embeddedFrame.src, shortEmbedUrl, 'Editing an existing post previews its Short');
shortEditor.context.destroyBlogEditors();
assertEmbedCleared(shortEditor, 'Replacing the editor unloads the Short');

const reopened = load(signed);
reopened.type('https://cdn.example/pending.mp4');
reopened.initialize();
assert.equal(reopened.timers.size, 0, 'Reinitialization disposes any old pending callback');
assert.equal(reopened.input.handlers.size, 2, 'Reinitializing a form retains just one handler per event');
reopened.context.destroyBlogEditors();
assert.equal(reopened.source.src, undefined, 'Replacing the editor stops media through the shared cleanup path');
assert.equal(reopened.input.handlers.size, 0);

const autoplayCode = fs.readFileSync(path.join(__dirname, '../Scripts/blog-video-autoplay.js'), 'utf8');

function makeFrame(manualUrl, autoplayUrl) {
    const frame = new Node();
    frame.src = manualUrl;
    frame.dataset = autoplayUrl ? { blogAutoplaySrc: autoplayUrl } : {};
    return frame;
}

function startAutoplay(frames, supportsObserver = true) {
    let observer;
    const document = {
        activeElement: null,
        querySelectorAll(selector) {
            assert.equal(selector, 'iframe[data-blog-autoplay-src]');
            return frames.filter(frame => Object.hasOwn(frame.dataset, 'blogAutoplaySrc'));
        }
    };
    class IntersectionObserver {
        constructor(callback, options) {
            assert.equal(observer, undefined, 'The page shares one observer across its players');
            observer = this;
            this.callback = callback;
            this.threshold = options.threshold;
            this.observed = [];
            this.disconnected = false;
        }
        observe(frame) { this.observed.push(frame); }
        disconnect() { this.disconnected = true; }
        emit(entries) {
            if (!this.disconnected) this.callback(entries, this);
        }
    }
    const window = supportsObserver ? { IntersectionObserver } : {};
    vm.runInNewContext(autoplayCode, { document, window, IntersectionObserver: window.IntersectionObserver });
    return { document, observer };
}

const embedView = fs.readFileSync(path.join(__dirname, '../Views/Shared/_BlogVideoEmbed.cshtml'), 'utf8');
assert.match(embedView, /data-blog-autoplay-src="@\(Model\.EmbedUrl \+ "&autoplay=1"\)"/, 'The published YouTube player requests autoplay with sound enabled');
const autoplayUrl = shortEmbedUrl + '&autoplay=1';
const focusedFrame = makeFrame(shortEmbedUrl, autoplayUrl);
const firstEligible = makeFrame(shortEmbedUrl, autoplayUrl);
const secondEligible = makeFrame(shortEmbedUrl, autoplayUrl);
const manualReel = makeFrame(reelUrl + 'embed/');
const autoplay = startAutoplay([focusedFrame, manualReel, firstEligible, secondEligible]);
assert.equal(autoplay.observer.threshold, 0.51, 'Autoplay waits until most of a Short is visible');
assert.deepEqual(autoplay.observer.observed, [focusedFrame, firstEligible, secondEligible]);

autoplay.document.activeElement = focusedFrame;
autoplay.observer.emit([
    { target: focusedFrame, isIntersecting: true, intersectionRatio: 0.9 },
    { target: firstEligible, isIntersecting: true, intersectionRatio: 0.5 },
    { target: secondEligible, isIntersecting: false, intersectionRatio: 0 }
]);
assert.equal(autoplay.observer.disconnected, false);
assert.equal(focusedFrame.srcWrites, 1, 'Autoplay leaves the focused player alone');
assert.equal(firstEligible.srcWrites, 1, 'A half-visible player stays in manual mode');
assert.equal(secondEligible.srcWrites, 1, 'An offscreen player stays in manual mode');

autoplay.observer.emit([
    { target: focusedFrame, isIntersecting: true, intersectionRatio: 0.95 },
    { target: firstEligible, isIntersecting: true, intersectionRatio: 0.51 },
    { target: secondEligible, isIntersecting: true, intersectionRatio: 0.75 }
]);
assert.equal(firstEligible.src, autoplayUrl, 'The first eligible Short switches to the autoplay URL');
assert.equal(focusedFrame.src, shortEmbedUrl, 'A focused player retains its manual URL');
assert.equal(secondEligible.src, shortEmbedUrl, 'A second visible Short retains its manual URL');
assert.equal(manualReel.src, reelUrl + 'embed/');
assert.equal(autoplay.observer.disconnected, true, 'Only one Short starts automatically on the page');

autoplay.observer.emit([{ target: secondEligible, isIntersecting: true, intersectionRatio: 1 }]);
assert.equal(secondEligible.srcWrites, 1, 'Scrolling farther down cannot start a second Short');

const manualShort = makeFrame(shortEmbedUrl, autoplayUrl);
assert.equal(startAutoplay([manualShort], false).observer, undefined);
assert.equal(manualShort.src, shortEmbedUrl, 'Without an observer the Short stays playable manually');

console.log('PASS: blog media previews, URL validation, modal cleanup, and one visible autoplay per page.');
