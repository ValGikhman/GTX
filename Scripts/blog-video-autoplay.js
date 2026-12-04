(function () {
    'use strict';

    if (!window.IntersectionObserver) return;

    const frames = document.querySelectorAll('iframe[data-blog-autoplay-src]');
    if (!frames.length) return;

    // YouTube requires a mostly visible player and only one automatic start at a time.
    const observer = new window.IntersectionObserver(function (entries) {
        const visible = entries.find(function (entry) {
            return entry.isIntersecting && entry.intersectionRatio > 0.5 && entry.target !== document.activeElement;
        });
        if (!visible) return;

        observer.disconnect();
        const frame = visible.target;
        frame.src = frame.dataset.blogAutoplaySrc;
    }, { threshold: 0.51 });

    frames.forEach(function (frame) { observer.observe(frame); });
})();
