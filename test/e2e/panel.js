// 끝에서 끝 시험용: 시험 화면을 새 탭에 열고, 그 탭의 DevTools 에서 DevTools++ 패널을 연다.
// DevTools 창(주소가 devtools:// 인 page 대상)에서 DevToolsAPI.showPanel 을 부르면 확장 패널이 뜨고,
// 패널은 주소가 chrome-extension://<id>/panel/panel.html 인 대상으로 보인다(2026-12-14, Chrome 159 실측).
import { sleep, until } from './chrome.js';

const PANEL_TITLE = 'DevTools++';

function session(cdp, sessionId) {
  return {
    sessionId,
    send: (method, params) => cdp.send(method, params, sessionId),
    async evaluate(expression) {
      const out = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
      return out.result.value;
    },
  };
}

export async function openPanel(browser, pageUrl) {
  const { cdp, extensionId } = browser;
  const attach = async (targetId) => session(cdp, (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId);

  // 처음 뜬 about:blank 탭은 확장이 올라오기 전에 DevTools 를 열었다. 닫아서 DevTools 창을 하나만 남긴다.
  const before = await browser.targets();
  const { targetId } = await cdp.send('Target.createTarget', { url: pageUrl });
  for (const t of before) {
    if (t.type === 'page' && t.url === 'about:blank') await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
  }

  const panelUrl = `chrome-extension://${extensionId}/panel/panel.html`;
  const view = `chrome-extension://${extensionId}${PANEL_TITLE.replace(/\s/g, '')}`;
  const fronts = new Map();   // DevTools 창의 targetId → session
  const panelTarget = await until(async () => {
    const targets = await browser.targets();
    const found = targets.find((t) => t.url === panelUrl);
    if (found) return found;
    for (const t of targets) {
      if (t.type !== 'page' || !t.url.startsWith('devtools://')) continue;
      if (!fronts.has(t.targetId)) fronts.set(t.targetId, await attach(t.targetId));
      await fronts.get(t.targetId).evaluate(`typeof DevToolsAPI !== 'undefined' && DevToolsAPI.showPanel(${JSON.stringify(view)})`).catch(() => {});
    }
    return null;
  }, 20000, 'the DevTools++ panel to open');

  const panel = await attach(panelTarget.targetId);
  const page = await attach(targetId);
  await page.send('Page.enable');
  await until(() => panel.evaluate('document.readyState === "complete"'), 8000, 'panel load');

  // 시험은 영어 화면을 본다. 브라우저의 언어가 한국어여서 한글로 떴으면 영어로 바꾼다(단추에는 바뀔 언어의 이름이 적혀 있다).
  await until(() => panel.evaluate('!!document.querySelector("#lang")'), 8000, 'the language button');
  await sleep(300);
  await panel.evaluate('document.querySelector("#lang").textContent === "English" && document.querySelector("#lang").click()');

  // 패널이 세 칸으로 보일 만큼 DevTools 창을 넓힌다.
  for (const frontId of fronts.keys()) {
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId: frontId });
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1400, height: 820 } });
    } catch { /* 창 크기를 못 바꿔도 시험은 돈다 */ }
  }

  return {
    evaluate: panel.evaluate,
    page: {
      evaluate: page.evaluate,
      async goto(url) {
        await page.send('Page.navigate', { url });
        await until(() => page.evaluate('document.readyState === "complete"').catch(() => false), 8000, `load of ${url}`);
        await sleep(150);
      },
    },
    // DevTools 창을 그림으로(PNG Buffer). 시험이 실패했을 때 화면을 보려고 둔다.
    async screenshot() {
      const front = [...fronts.values()][0];
      const { data } = await front.send('Page.captureScreenshot', { format: 'png' });
      return Buffer.from(data, 'base64');
    },
    async closeDevTools() {
      for (const frontId of fronts.keys()) await cdp.send('Target.closeTarget', { targetId: frontId }).catch(() => {});
    },
  };
}
