import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import os from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const rounded = value => Number.isFinite(value) ? Number(value.toFixed(3)) : null;
const delta = (end, start) => Number.isFinite(end) && Number.isFinite(start) ? Math.max(0, end - start) : null;
export function summarize(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return { count: sorted.length, average: sorted.length ? rounded(sorted.reduce((a, b) => a + b, 0) / sorted.length) : null,
    p50: sorted.length ? rounded(sorted[Math.ceil(sorted.length * .5) - 1]) : null,
    p95: sorted.length ? rounded(sorted[Math.ceil(sorted.length * .95) - 1]) : null,
    max: sorted.length ? rounded(sorted.at(-1)) : null };
}
const systemCpu = () => os.cpus().reduce((total, cpu) => {
  total.idle += cpu.times.idle;
  total.total += Object.values(cpu.times).reduce((a, b) => a + b, 0);
  return total;
}, { idle: 0, total: 0 });

export class CollectorDiagnostics {
  constructor({ sampleIntervalMs = 100 } = {}) {
    this.sampleIntervalMs = sampleIntervalMs;
    this.context = new AsyncLocalStorage(); this.requestRows = new WeakMap(); this.socketRows = new WeakMap();
    this.requests = []; this.connections = []; this.resources = []; this.observerErrors = [];
    this.subscriptions = []; this.socketCleanup = []; this.nextSocketId = 1;
  }
  subscribe(name, callback) {
    const target = channel(name);
    const safe = message => { try { callback(message); } catch (error) { this.observerErrors.push({ channel: name, message: error.message }); } };
    target.subscribe(safe); this.subscriptions.push(() => target.unsubscribe(safe));
  }
  start() {
    this.started = performance.now(); this.cpuStart = process.cpuUsage(); this.cpuLast = this.cpuStart;
    this.cpuSystemStart = systemCpu(); this.cpuSystemLast = this.cpuSystemStart;
    this.lastSample = this.started; this.eluStart = performance.eventLoopUtilization();
    this.loop = monitorEventLoopDelay({ resolution: 10 }); this.loop.enable();
    this.subscribe('undici:request:create', ({ request }) => {
      const row = this.context.getStore();
      if (row) { row.createdAt = performance.now(); this.requestRows.set(request, row); }
    });
    this.subscribe('undici:client:beforeConnect', () => {
      const row = this.context.getStore();
      if (row) (row.connectionStarts ??= []).push(performance.now());
    });
    this.subscribe('net.client.socket', ({ socket }) => {
      const row = this.context.getStore(); if (!row) return;
      const now = performance.now();
      const connection = { id: this.nextSocketId++, startAt: row.connectionStarts?.shift() ?? now, socketCreatedAt: now, uses: 0, lookupEvents: 0 };
      this.connections.push(connection); this.socketRows.set(socket, connection);
      const lookup = error => { connection.lookupAt = performance.now(); connection.lookupEvents++; if (error) connection.lookupError = error.code; };
      const connect = () => { connection.tcpReadyAt = performance.now(); };
      const secure = () => { connection.tlsReadyAt = performance.now(); };
      socket.on('lookup', lookup); socket.once('connect', connect); socket.once('secureConnect', secure);
      this.socketCleanup.push(() => { socket.removeListener('lookup', lookup); socket.removeListener('connect', connect); socket.removeListener('secureConnect', secure); });
    });
    this.subscribe('undici:client:connected', ({ socket }) => {
      let connection = this.socketRows.get(socket);
      if (!connection) {
        const row = this.context.getStore(); if (!row) return;
        connection = { id: this.nextSocketId++, startAt: row.connectionStarts?.shift() ?? null, uses: 0, lookupEvents: 0, socketEventMissing: true };
        this.connections.push(connection); this.socketRows.set(socket, connection);
      }
      connection.readyAt = performance.now(); connection.encrypted = Boolean(socket.encrypted);
      connection.alpn = socket.alpnProtocol || null;
    });
    this.subscribe('undici:client:sendHeaders', ({ request, socket }) => {
      const row = this.requestRows.get(request); if (!row) return;
      const connection = this.socketRows.get(socket);
      row.headersSentAt = performance.now();
      if (connection) {
        row.socketId = connection.id; row.reusedSocket = connection.uses > 0; connection.uses++;
        if (!connection.watchingData) {
          // HTTP/1 connections have one request in flight. Observe decrypted
          // response bytes ahead of the parser; do not read or alter the stream.
          const data = () => {
            const active = connection.activeRequest;
            if (active && active.firstByteAt === undefined && connection.alpn !== 'h2') active.firstByteAt = performance.now();
          };
          socket.prependListener('data', data); connection.watchingData = true;
          this.socketCleanup.push(() => socket.removeListener('data', data));
        }
        if (connection.activeRequest && connection.activeRequest.bodyCompleteAt === undefined) connection.overlappingRequests = true;
        connection.activeRequest = row;
      }
    });
    this.subscribe('undici:request:bodySent', ({ request }) => {
      const row = this.requestRows.get(request); if (row) row.sentAt = performance.now();
    });
    this.subscribe('undici:request:headers', ({ request, response }) => {
      const row = this.requestRows.get(request);
      if (row) { row.headersAt = performance.now(); row.status = response.statusCode; }
    });
    this.subscribe('undici:request:trailers', ({ request }) => {
      const row = this.requestRows.get(request); if (row) row.bodyCompleteAt = performance.now();
    });
    this.sample(); this.timer = setInterval(() => this.sample(), this.sampleIntervalMs);
  }
  async trace(pair, action) {
    const row = { id: this.requests.length + 1, pair, startAt: performance.now() };
    this.requests.push(row);
    try { return await this.context.run(row, action); }
    catch (error) { row.error = { name: error.name, message: error.message }; throw error; }
    finally { row.endAt = performance.now(); }
  }
  sample() {
    const now = performance.now(), cpu = process.cpuUsage(), system = systemCpu();
    const elapsedUs = (now - this.lastSample) * 1000;
    const corePercent = elapsedUs > 0 ? (cpu.user - this.cpuLast.user + cpu.system - this.cpuLast.system) / elapsedUs * 100 : 0;
    const totalTicks = system.total - this.cpuSystemLast.total;
    const memory = process.memoryUsage();
    this.resources.push({ elapsedMs: rounded(now - this.started), intervalMs: rounded(now - this.lastSample),
      processCpuOneCorePercent: rounded(corePercent), processCpuMachinePercent: rounded(corePercent / os.cpus().length),
      systemCpuPercent: totalTicks > 0 ? rounded((1 - (system.idle - this.cpuSystemLast.idle) / totalTicks) * 100) : null,
      rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, externalBytes: memory.external,
      systemMemoryUsedPercent: rounded((1 - os.freemem() / os.totalmem()) * 100), availableMemoryBytes: os.freemem() });
    this.cpuLast = cpu; this.cpuSystemLast = system; this.lastSample = now;
  }
  stop() {
    clearInterval(this.timer); this.sample();
    const end = performance.now(), cpu = process.cpuUsage(this.cpuStart), system = systemCpu();
    const elu = performance.eventLoopUtilization(this.eluStart); this.loop.disable();
    for (const cleanup of [...this.subscriptions, ...this.socketCleanup]) cleanup();
    const connectionMap = new Map(this.connections.map(connection => [connection.id, connection]));
    const requests = this.requests.map(row => {
      const connection = connectionMap.get(row.socketId);
      return { id: row.id, pair: row.pair, elapsedStartMs: rounded(row.startAt - this.started), status: row.status ?? null,
        socketId: row.socketId ?? null, reusedSocket: row.reusedSocket ?? null,
        preSendMs: rounded(delta(row.headersSentAt, row.startAt)),
        writeMs: rounded(delta(row.sentAt, row.headersSentAt)),
        firstResponseWaitMs: connection?.overlappingRequests ? null : rounded(delta(row.firstByteAt, row.sentAt)),
        responseHeadersWaitMs: rounded(delta(row.headersAt, row.sentAt)),
        responseDownloadMs: rounded(delta(row.bodyCompleteAt, row.headersAt)),
        completeMs: rounded(delta(row.endAt, row.startAt)),
        freshConnectionMs: row.reusedSocket === false ? rounded(delta(connection?.readyAt, connection?.startAt)) : 0,
        error: row.error ?? null };
    });
    const connections = this.connections.map(connection => ({ id: connection.id, encrypted: connection.encrypted,
      uses: connection.uses, lookupEvents: connection.lookupEvents, socketEventMissing: connection.socketEventMissing ?? false,
      elapsedStartMs: rounded(connection.startAt - this.started),
      establishmentMs: rounded(delta(connection.readyAt, connection.startAt)),
      dnsMs: rounded(delta(connection.lookupAt, connection.socketCreatedAt)),
      tcpMs: rounded(delta(connection.tcpReadyAt, connection.lookupAt ?? connection.socketCreatedAt)),
      tlsMs: connection.encrypted ? rounded(delta(connection.tlsReadyAt ?? connection.readyAt, connection.tcpReadyAt)) : null,
      overlappingRequests: connection.overlappingRequests ?? false, alpn: connection.alpn }));
    const memoryStart = this.resources[0], memoryEnd = this.resources.at(-1), intervalRows = this.resources.filter(row => row.intervalMs >= 50);
    const totalUs = (end - this.started) * 1000;
    const processCorePercent = (cpu.user + cpu.system) / totalUs * 100;
    const systemTicks = system.total - this.cpuSystemStart.total;
    return { hardware: { logicalCpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, totalMemoryBytes: os.totalmem(), node: process.version, undici: process.versions.undici },
      durationMs: rounded(end - this.started),
      cpu: { userMs: rounded(cpu.user / 1000), systemMs: rounded(cpu.system / 1000),
        processOneCoreAveragePercent: rounded(processCorePercent), processMachineAveragePercent: rounded(processCorePercent / os.cpus().length),
        processOneCorePeakSamplePercent: Math.max(...intervalRows.map(row => row.processCpuOneCorePercent)),
        systemAveragePercent: systemTicks > 0 ? rounded((1 - (system.idle - this.cpuSystemStart.idle) / systemTicks) * 100) : null,
        systemPeakSamplePercent: Math.max(...intervalRows.map(row => row.systemCpuPercent ?? 0)), sampleIntervalMs: this.sampleIntervalMs },
      memory: { processRssStartBytes: memoryStart.rssBytes, processRssEndBytes: memoryEnd.rssBytes,
        processRssPeakBytes: Math.max(...this.resources.map(row => row.rssBytes)),
        heapUsedPeakBytes: Math.max(...this.resources.map(row => row.heapUsedBytes)),
        systemUsedStartPercent: memoryStart.systemMemoryUsedPercent, systemUsedPeakPercent: Math.max(...this.resources.map(row => row.systemMemoryUsedPercent)),
        systemAvailableMinimumBytes: Math.min(...this.resources.map(row => row.availableMemoryBytes)) },
      eventLoop: { utilizationPercent: rounded(elu.utilization * 100), meanDelayMs: rounded(this.loop.mean / 1e6), p95DelayMs: rounded(this.loop.percentile(95) / 1e6), maxDelayMs: rounded(this.loop.max / 1e6), resolutionMs: 10 },
      coverage: { requests: requests.length, firstResponseTimings: requests.filter(row => row.firstResponseWaitMs !== null).length,
        connectedSockets: connections.length, socketEventMissing: connections.filter(row => row.socketEventMissing).length,
        freshRequests: requests.filter(row => row.reusedSocket === false).length, reusedRequests: requests.filter(row => row.reusedSocket === true).length,
        overlappingSockets: connections.filter(row => row.overlappingRequests).length, observerErrors: this.observerErrors },
      phasesMs: Object.fromEntries(['preSendMs','writeMs','firstResponseWaitMs','responseHeadersWaitMs','responseDownloadMs','completeMs'].map(key => [key, summarize(requests.map(row => row[key]))])),
      connectionPhasesMs: Object.fromEntries(['establishmentMs','dnsMs','tcpMs','tlsMs'].map(key => [key, summarize(connections.map(row => row[key]))])),
      byConnectionUse: Object.fromEntries([false,true].map(reused => [reused ? 'reused' : 'fresh', {
        count: requests.filter(row => row.reusedSocket === reused).length,
        preSendMs: summarize(requests.filter(row => row.reusedSocket === reused).map(row => row.preSendMs)),
        firstResponseWaitMs: summarize(requests.filter(row => row.reusedSocket === reused).map(row => row.firstResponseWaitMs)),
        completeMs: summarize(requests.filter(row => row.reusedSocket === reused).map(row => row.completeMs)),
      }])), resources: this.resources, requests, connections,
      interpretation: { firstResponseWait: 'From request fully sent to first decrypted response byte observed locally. Includes network RTT, remote queuing/processing, and local scheduling; not pure server compute.',
        connectionEstablishment: 'Per socket, from Undici beforeConnect (or socket creation fallback) to connected. Reused requests do not establish a new connection.',
        cpu: 'Process CPU one-core equivalent can exceed 100% across native threads; machine share divides by logical CPUs. System CPU includes other applications.',
        sampling: '100ms process/system samples and 10ms event-loop histogram add observation overhead. No swap/page-fault counters recorded.' } };
  }
}
