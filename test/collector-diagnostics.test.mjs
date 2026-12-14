import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { CollectorDiagnostics } from './support/collector-diagnostics.mjs';

test('동일 fetch에서 연결·첫 응답·자원 지표를 기록하고 연결 재사용을 구분한다', async t => {
  const server = http.createServer((_req, res) => setTimeout(() => { res.setHeader('Content-Type','application/json'); res.end('{"ok":true}'); }, 35));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const observer = new CollectorDiagnostics({ sampleIntervalMs: 20 }); observer.start();
  const url = `http://127.0.0.1:${server.address().port}/`;
  for (let i=0;i<3;i++) {
    assert.deepEqual(await observer.trace(`pair-${i}`,async()=>{ const response=await fetch(url); return response.json(); }),{ok:true});
    await new Promise(resolve => setTimeout(resolve,5));
  }
  const result=observer.stop();
  assert.equal(result.coverage.requests,3);
  assert.equal(result.coverage.firstResponseTimings,3);
  assert.equal(result.coverage.socketEventMissing,0);
  assert.equal(result.coverage.overlappingSockets,0);
  assert.deepEqual(result.coverage.observerErrors,[]);
  assert.ok(result.coverage.reusedRequests>=1);
  assert.ok(result.requests.every(row=>row.firstResponseWaitMs>=25));
  assert.ok(result.connectionPhasesMs.tcpMs.count>=1);
  assert.ok(result.resources.length>=3);
  assert.ok(result.memory.processRssPeakBytes>0);
  assert.ok(Number.isFinite(result.cpu.processOneCoreAveragePercent));
});
