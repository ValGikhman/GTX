(function ($) {
    'use strict';

    $(function () {
        var $docs = $('[data-docs]');
        if (!$docs.length) {
            return;
        }

        var $form = $docs.find('[data-docs-search]');
        var $query = $form.find('[data-docs-query]');
        var $clear = $docs.find('[data-docs-clear]');
        var $results = $docs.find('[data-docs-results]');
        var $anchorStatus = $docs.find('[data-docs-anchor-status]');
        var $status = $docs.find('[data-docs-status], [data-docs-result-heading]');
        var $list = $results.find('[data-docs-list]');
        var navigation = $docs.find('[data-docs-section]').toArray();
        var $navLinks = $docs.find('[data-docs-nav]');
        var scrollContainer = $docs.closest('.body-content')[0] || document.scrollingElement;
        var currentSection;
        var navigationFrame;
        var searchTimer;
        var stopWords = /^(a|an|and|are|at|be|can|could|did|do|does|for|from|how|i|if|in|into|is|it|me|my|of|on|or|please|should|the|this|to|what|when|where|which|who|why|will|with|would|you|your)$/;

        var entries = $docs.find('[data-docs-article][id]').map(function (order, article) {
            var $article = $(article);
            var title = cleanText($article.find('[data-docs-title]').first().text());
            var summary = cleanText($article.find('[data-docs-summary]').first().text());
            var category = $article.attr('data-docs-category') || '';
            var blocks = $article.find('p, [data-docs-instruction], li:not([data-docs-step]), dt, dd').map(function () {
                var block = cleanText($(this).text());
                return block || null;
            }).get();

            return {
                element: article,
                order: order,
                title: title,
                summary: summary,
                category: category,
                blocks: blocks,
                fields: [
                    indexField(title, 15),
                    indexField($article.attr('data-docs-keywords') || '', 10),
                    indexField(category, 6),
                    indexField(summary, 7),
                    indexField(blocks.join(' '), 3)
                ]
            };
        }).get();

        function cleanText(value) {
            return value.replace(/\s+/g, ' ').trim();
        }

        function tokenize(value) {
            return (value.toLowerCase().match(/[a-z0-9]+/g) || []).filter(function (word) {
                return !stopWords.test(word);
            });
        }

        function indexField(value, weight) {
            var tokens = tokenize(value);
            return {
                phrase: ' ' + tokens.join(' ') + ' ',
                words: Array.from(new Set(tokens)),
                weight: weight
            };
        }

        function isOneEditAway(term, word) {
            if (Math.abs(term.length - word.length) > 1) {
                return false;
            }

            var offset = 0;
            while (offset < term.length && term[offset] === word[offset]) {
                offset++;
            }

            if (term.length === word.length) {
                return term.slice(offset + 1) === word.slice(offset + 1) ||
                    (term[offset] === word[offset + 1] && term[offset + 1] === word[offset] &&
                        term.slice(offset + 2) === word.slice(offset + 2));
            }

            var longer = term.length > word.length ? term : word;
            var shorter = term.length > word.length ? word : term;
            return longer.slice(offset + 1) === shorter.slice(offset);
        }

        function wordScore(term, word) {
            if (word === term) {
                return 1;
            }
            if (term.length >= 3 && word.indexOf(term) === 0) {
                return 0.65;
            }
            if (term.length >= 4 && !/\d/.test(term) && !/\d/.test(word) && isOneEditAway(term, word)) {
                return 0.35;
            }
            return 0;
        }

        function fieldScore(term, field) {
            var score = 0;
            for (var i = 0; i < field.words.length && score < 1; i++) {
                score = Math.max(score, wordScore(term, field.words[i]));
            }
            return score * field.weight;
        }

        function rank(entry, terms, phrase) {
            var matched = 0;
            var score = 0;

            terms.forEach(function (term) {
                var best = Math.max.apply(null, entry.fields.map(function (field) {
                    return fieldScore(term, field);
                }));
                if (best > 0) {
                    matched++;
                    score += best;
                }
            });

            if (terms.length > 1) {
                entry.fields.slice(0, 4).forEach(function (field) {
                    if (field.phrase.indexOf(phrase) !== -1) {
                        score += field.weight;
                    }
                });
            }

            return { entry: entry, matched: matched, score: score };
        }

        function addHighlights(element, value, terms) {
            var words = /[a-z0-9]+/gi;
            var match;
            var start = 0;

            while ((match = words.exec(value)) !== null) {
                if (terms.some(function (term) { return wordScore(term, match[0].toLowerCase()) > 0; })) {
                    element.appendChild(document.createTextNode(value.slice(start, match.index)));
                    var mark = document.createElement('mark');
                    mark.textContent = match[0];
                    element.appendChild(mark);
                    start = words.lastIndex;
                }
            }
            element.appendChild(document.createTextNode(value.slice(start)));
        }

        function getSnippet(entry, terms) {
            var snippet = entry.summary || entry.blocks[0] || '';
            var best = 0;

            entry.blocks.forEach(function (block) {
                var field = indexField(block, 1);
                var score = terms.reduce(function (total, term) {
                    return total + fieldScore(term, field);
                }, 0);
                if (score > best) {
                    best = score;
                    snippet = block;
                }
            });

            if (snippet.length <= 160) {
                return snippet;
            }

            var words = /[a-z0-9]+/gi;
            var match;
            var start = 0;
            while ((match = words.exec(snippet)) !== null) {
                if (terms.some(function (term) { return wordScore(term, match[0].toLowerCase()) > 0; })) {
                    start = Math.max(0, match.index - 45);
                    break;
                }
            }
            var end = start + 157;
            if (start > 0) {
                start = snippet.lastIndexOf(' ', start) + 1;
            }
            if (end < snippet.length && snippet.lastIndexOf(' ', end) > start) {
                end = snippet.lastIndexOf(' ', end);
            }
            return (start ? '...' : '') + snippet.slice(start, end) + (end < snippet.length ? '...' : '');
        }

        function renderResult(result, terms) {
            var entry = result.entry;
            var $link = $('<a class="gtx-docs-result-link list-group-item-action d-block p-3"></a>')
                .attr('href', '#' + entry.element.id);
            var $title = $('<span class="gtx-docs-result-title d-block"></span>');
            var $snippet = $('<span class="gtx-docs-result-snippet d-block"></span>');

            addHighlights($title[0], entry.title, terms);
            addHighlights($snippet[0], getSnippet(entry, terms), terms);
            $link.append($('<span class="gtx-docs-result-category d-block"></span>').text(entry.category), $title, $snippet);
            return $('<li class="gtx-docs-result list-group-item p-0"></li>').append($link)[0];
        }

        function search() {
            var value = cleanText($query.val().slice(0, 120));
            $clear.prop('hidden', !value);
            $list.empty();
            $results.prop('hidden', !value);
            if (!value) {
                $status.empty();
                return;
            }

            var tokens = tokenize(value);
            var terms = Array.from(new Set(tokens));
            var phrase = ' ' + tokens.join(' ') + ' ';
            var matches = entries.map(function (entry) {
                return rank(entry, terms, phrase);
            }).filter(function (result) {
                return result.matched > 0 && result.matched >= Math.ceil(terms.length * 0.6);
            });
            var fullMatches = matches.filter(function (result) { return result.matched === terms.length; });
            var ranked = fullMatches.length ? fullMatches : matches;

            ranked.sort(function (a, b) {
                return b.matched - a.matched || b.score - a.score || a.entry.order - b.entry.order;
            });
            $list.append(ranked.map(function (result) { return renderResult(result, terms); }));

            if (!terms.length) {
                $status.text('Enter a topic such as inventory or staff access.');
            } else if (!ranked.length) {
                $status.text('No results for "' + value + '". Try a shorter phrase or browse the topics below.');
            } else {
                var label = fullMatches.length ? (ranked.length === 1 ? 'result' : 'results') :
                    (ranked.length === 1 ? 'close match' : 'close matches');
                $status.text(ranked.length + ' ' + label + ' for "' + value + '".');
            }
        }

        function scheduleSearch() {
            window.clearTimeout(searchTimer);
            searchTimer = window.setTimeout(search, 120);
        }

        function searchNow() {
            window.clearTimeout(searchTimer);
            search();
        }

        function focusResult(index) {
            var links = $list.find('.gtx-docs-result-link');
            if (links.length) {
                links.eq(index).trigger('focus');
            }
        }

        function setCurrent(section) {
            if (!section || currentSection === section) {
                return;
            }
            currentSection = section;
            $navLinks.each(function () {
                if (this.getAttribute('href') === '#' + section.id) {
                    this.setAttribute('aria-current', 'location');
                } else {
                    this.removeAttribute('aria-current');
                }
            });
        }

        function getHashTarget() {
            return document.getElementById(window.location.hash.slice(1));
        }

        function syncHash() {
            var target = getHashTarget();
            $anchorStatus.prop('hidden', !window.location.hash || $docs[0].contains(target));
            setCurrent($(target).closest('[data-docs-section]')[0]);
        }

        function syncNavigation() {
            navigationFrame = null;
            var bounds = scrollContainer === document.scrollingElement ? { top: 0, bottom: window.innerHeight } :
                scrollContainer.getBoundingClientRect();
            var scrollMargin = parseFloat(window.getComputedStyle(navigation[0]).scrollMarginTop) || 0;
            var scrollPadding = parseFloat(window.getComputedStyle(scrollContainer).scrollPaddingTop) || 0;
            var position = bounds.top + scrollPadding + scrollMargin;
            var section = navigation[0];
            var atBottom = scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 2;

            navigation.forEach(function (candidate) {
                var top = candidate.getBoundingClientRect().top;
                if (top <= position + 2 || (atBottom && top < bounds.bottom)) {
                    section = candidate;
                }
            });
            setCurrent(section);
        }

        function scheduleNavigation() {
            if (navigationFrame == null) {
                navigationFrame = window.requestAnimationFrame(syncNavigation);
            }
        }

        if (navigation.length && $navLinks.length) {
            $(scrollContainer === document.scrollingElement ? window : scrollContainer).on('scroll.gtxDocs', scheduleNavigation);
            $(window).on('resize.gtxDocs load.gtxDocs', scheduleNavigation).on('hashchange.gtxDocs', syncHash);
            syncNavigation();
            syncHash();
        }

        $(window).on('pageshow.gtxDocs', function (event) {
            if ((event.originalEvent || event).persisted) {
                window.location.reload();
            }
        });

        $form.prop('hidden', false).on('submit', function (event) {
            event.preventDefault();
            searchNow();
            var firstResult = $list.find('.gtx-docs-result-link')[0];
            if (firstResult) {
                firstResult.click();
            }
        });
        $query.on('input compositionend', function (event) {
            if (!event.originalEvent || !event.originalEvent.isComposing) {
                scheduleSearch();
            }
        }).on('keydown', function (event) {
            if (event.key === 'Escape' && $query.val()) {
                event.preventDefault();
                $query.val('');
                searchNow();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if ($list.children().length) {
                    event.preventDefault();
                    focusResult(event.key === 'ArrowDown' ? 0 : -1);
                }
            }
        });
        $clear.on('click', function () {
            $query.val('').trigger('focus');
            searchNow();
        });
        $docs.on('click', '[data-docs-suggestion]', function () {
            $query.val($(this).attr('data-docs-suggestion')).trigger('focus');
            searchNow();
        });
        $list.on('keydown', '.gtx-docs-result-link', function (event) {
            if (event.key === 'Escape' || event.key === 'ArrowUp') {
                event.preventDefault();
                var index = $(this).parent().index();
                if (event.key === 'Escape' || index === 0) {
                    $query.trigger('focus');
                } else {
                    focusResult(index - 1);
                }
            } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                focusResult($(this).parent().index() + 1);
            }
        }).on('click', '.gtx-docs-result-link', function (event) {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
                return;
            }
            var target = document.getElementById(this.hash.slice(1));
            if (target) {
                window.requestAnimationFrame(function () {
                    target.focus({ preventScroll: true });
                });
            }
        });
        $(document).on('keydown.gtxDocs', function (event) {
            if (event.key === '/' && !event.isDefaultPrevented() &&
                !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
                !$(event.target).closest('input, textarea, select, [contenteditable], [role="textbox"]').length &&
                !$('.modal.show, [aria-modal="true"]').filter(':visible').length) {
                event.preventDefault();
                $query.trigger('focus');
            }
        });
        searchNow();

        var initialTarget = getHashTarget();
        if (initialTarget && $docs[0].contains(initialTarget)) {
            window.requestAnimationFrame(function () {
                if (getHashTarget() === initialTarget) {
                    initialTarget.scrollIntoView({ block: 'start' });
                }
            });
        }
    });
}(jQuery));
