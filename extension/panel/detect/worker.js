// 탐지 워커: 받은 기록을 훑어 답한다. 패널의 화면 스레드를 막지 않으려고 따로 돈다.
import { scanRecord } from './scan.js';

self.onmessage = (event) => {
  const { id, record, opts } = event.data;
  self.postMessage({ id, ...scanRecord(record, opts) });
};
