// Builds a synthetic transcript panel with a virtual list, for tests.
// All names and text are invented. The structure is an approximation of a
// transcript panel, NOT a copy of the real Teams page.
//
// Layouts:
//   "stream"   class names and attributes that the built-in Stream adapter looks for
//   "generic"  no useful class names, no list positions (the heuristic adapter must work)
(function (scope) {
  var SPEAKERS = ['Avery Stone', 'Blake Rivers', 'Casey Lin', 'Devon Marsh'];

  function stamp(totalSeconds) {
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    var two = function (value) { return String(value).padStart(2, '0'); };
    return hours > 0 ? hours + ':' + two(minutes) + ':' + two(seconds) : minutes + ':' + two(seconds);
  }

  function lineData(index) {
    return {
      index: index,
      speaker: SPEAKERS[Math.floor(index / 3) % SPEAKERS.length],
      seconds: index * 7,
      timestamp: stamp(index * 7),
      text: 'Line ' + (index + 1) + '. Synthetic sentence number ' + (index + 1) + ' about the project plan.',
    };
  }

  function element(doc, tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function streamCell(doc, line, count, rowHeight) {
    var cell = element(doc, 'div', 'ms-List-cell');
    cell.setAttribute('data-list-index', String(line.index));
    cell.style.cssText = 'position:absolute;left:0;right:0;top:' + line.index * rowHeight + 'px;height:' + rowHeight + 'px';
    var item = element(doc, 'div', 'listItem-41');
    item.id = 'sub-entry-' + line.index;
    item.setAttribute('role', 'listitem');
    item.setAttribute('aria-setsize', String(count));
    item.setAttribute('aria-posinset', String(line.index + 1));
    var header = element(doc, 'div', 'itemHeader-17');
    header.append(
      element(doc, 'span', 'itemDisplayName-123', line.speaker),
      element(doc, 'span', 'screenReaderFriendlyHiddenTag-55 sr-only', line.seconds + ' seconds'),
      element(doc, 'span', 'baseTimestamp-77', line.timestamp)
    );
    item.append(header, element(doc, 'div', 'entryText-99', line.text));
    cell.append(item);
    return cell;
  }

  function genericCell(doc, line, rowHeight) {
    var row = element(doc, 'div', 'r');
    row.style.cssText = 'position:absolute;left:0;right:0;top:' + line.index * rowHeight + 'px;height:' + rowHeight + 'px';
    var header = element(doc, 'div', 'h');
    var previous = line.index > 0 ? lineData(line.index - 1).speaker : null;
    // A line from the same speaker as the line before it shows no name.
    if (previous !== line.speaker) {
      var initials = line.speaker.split(' ').map(function (part) { return part[0]; }).join('');
      header.append(element(doc, 'span', 'a', initials), element(doc, 'b', '', line.speaker));
    }
    header.append(element(doc, 'i', '', line.timestamp));
    row.append(header, element(doc, 'p', '', line.text));
    return row;
  }

  function buildMockTranscript(doc, options) {
    var o = Object.assign(
      { count: 500, layout: 'stream', rowHeight: 64, viewport: 480, buffer: 3, simulateLayout: false, asyncMs: 0 },
      options || {}
    );
    var pane = element(doc, 'div', 'transcript-pane');
    pane.id = 'transcriptPane';
    var scroller = element(doc, 'div', o.layout === 'stream' ? 'ms-FocusZone' : 'box');
    if (o.layout === 'stream') scroller.setAttribute('data-is-scrollable', 'true');
    scroller.style.cssText = 'height:' + o.viewport + 'px;overflow-y:auto;position:relative';
    var list = element(doc, 'div', o.layout === 'stream' ? 'ms-List' : 'l');
    list.setAttribute('role', 'list');
    list.style.cssText = 'position:relative;height:' + o.count * o.rowHeight + 'px';
    scroller.append(list);
    pane.append(scroller);

    var top = 0;
    var shownFirst = -1;
    var shownLast = -1;
    function position() { return o.simulateLayout ? top : scroller.scrollTop; }
    function renderNow() {
      var first = Math.max(0, Math.floor(position() / o.rowHeight) - o.buffer);
      var last = Math.min(o.count - 1, Math.ceil((position() + o.viewport) / o.rowHeight) + o.buffer);
      if (first === shownFirst && last === shownLast) return;
      shownFirst = first;
      shownLast = last;
      while (list.firstChild) list.removeChild(list.firstChild);
      for (var index = first; index <= last; index += 1) {
        var line = lineData(index);
        list.append(o.layout === 'stream' ? streamCell(doc, line, o.count, o.rowHeight) : genericCell(doc, line, o.rowHeight));
      }
    }
    function render() {
      if (o.asyncMs > 0) setTimeout(renderNow, o.asyncMs);
      else renderNow();
    }

    if (o.simulateLayout) {
      // jsdom has no layout, so the test gives the scroll values.
      var max = Math.max(0, o.count * o.rowHeight - o.viewport);
      Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        get: function () { return top; },
        set: function (value) { top = Math.max(0, Math.min(max, Number(value) || 0)); render(); },
      });
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: function () { return o.count * o.rowHeight; } });
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: function () { return o.viewport; } });
    } else {
      scroller.addEventListener('scroll', render);
    }
    renderNow();
    return { pane: pane, scroller: scroller, list: list };
  }

  scope.buildMockTranscript = buildMockTranscript;
  scope.mockLineData = lineData;
})(typeof globalThis !== 'undefined' ? globalThis : window);
