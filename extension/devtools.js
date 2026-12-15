// DevTools 에 패널을 등록한다. 그 밖의 일은 패널(panel/main.js)이 한다.
chrome.devtools.panels.create('DevTools++', null, 'panel/panel.html');
