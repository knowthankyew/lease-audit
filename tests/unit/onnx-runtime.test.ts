import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as ort from 'onnxruntime-web';
import { EdgeInferenceService } from '../../src/core/edge-inference/edge-service';
import type {
  EdgeWorkerInboundMessage,
  EdgeWorkerOutboundMessage,
  SemanticAnalysisResult,
} from '../../src/core/edge-inference/types';

describe('ONNX Runtime Web Integration (Phase 3b)', () => {
  let service: EdgeInferenceService;

  beforeEach(() => {
    service = new EdgeInferenceService();
  });

  it('bridges INIT, LOAD_MODEL, ANALYZE_CLAUSE, and TERMINATE messages across the Worker lifecycle', async () => {
    const outboundMessages: EdgeWorkerInboundMessage[] = [];
    let terminateCalls = 0;

    const expectedResult: SemanticAnalysisResult = {
      clauseId: 'worker-clause-1',
      semanticRiskScore: 88,
      unconscionabilitySeverity: 'High',
      keyRisks: ['Waiver of statutory warranty of habitability'],
      hiddenWaiversDetected: ['Statutory Warranty of Habitability Waiver'],
      statutoryCorroboration: 'Cal. Civ. Code § 1941.1',
      aiCounterAmendment: 'Strike any as-is waiver of habitability obligations.',
      tokensGenerated: 8,
      tokensPerSec: 22.0,
      latencyMs: 120,
      executionProvider: 'wasm',
    };

    class MockWorker {
      public onmessage: ((event: MessageEvent<EdgeWorkerOutboundMessage>) => void) | null = null;
      public onerror: ((err: ErrorEvent) => void) | null = null;

      public postMessage(msg: EdgeWorkerInboundMessage): void {
        outboundMessages.push(msg);

        if (msg.type === 'INIT') {
          this.onmessage?.({
            data: {
              type: 'STATUS_CHANGED',
              status: 'ready',
              executionProvider: 'wasm',
              modelLoaded: false,
              message: 'Edge semantic engine ready via WASM.',
            },
          } as MessageEvent<EdgeWorkerOutboundMessage>);
        } else if (msg.type === 'LOAD_MODEL') {
          this.onmessage?.({
            data: {
              type: 'STATUS_CHANGED',
              status: 'ready',
              executionProvider: 'wasm',
              modelLoaded: true,
              message: 'ONNX Runtime Web active via WASM.',
            },
          } as MessageEvent<EdgeWorkerOutboundMessage>);
        } else if (msg.type === 'ANALYZE_CLAUSE') {
          this.onmessage?.({
            data: {
              type: 'STATUS_CHANGED',
              status: 'inferring',
              executionProvider: 'wasm',
              modelLoaded: true,
            },
          } as MessageEvent<EdgeWorkerOutboundMessage>);
          this.onmessage?.({
            data: {
              type: 'INFERENCE_COMPLETE',
              clauseId: msg.clauseId,
              result: expectedResult,
            },
          } as MessageEvent<EdgeWorkerOutboundMessage>);
          this.onmessage?.({
            data: {
              type: 'STATUS_CHANGED',
              status: 'ready',
              executionProvider: 'wasm',
              modelLoaded: true,
            },
          } as MessageEvent<EdgeWorkerOutboundMessage>);
        }
      }

      public terminate(): void {
        terminateCalls += 1;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    try {
      const workerService = new EdgeInferenceService();
      const observedStatuses: string[] = [];
      workerService.addStatusListener((status) => {
        observedStatuses.push(status);
      });

      await workerService.initialize();
      expect(workerService.getStatus()).toBe('ready');
      expect(workerService.getExecutionProvider()).toBe('wasm');
      expect(workerService.isModelLoaded()).toBe(false);

      const dummyWeights = new Uint8Array([0x08, 0x01, 0x12, 0x04, 0x6d, 0x6f, 0x63, 0x6b]);
      await workerService.loadModel(dummyWeights.buffer);
      expect(workerService.isModelLoaded()).toBe(true);

      const result = await workerService.analyzeClause(
        'worker-clause-1',
        'Tenant takes premises AS-IS with all faults.',
        'CA'
      );

      expect(result).toEqual(expectedResult);
      expect(workerService.getCachedResult('worker-clause-1')).toEqual(expectedResult);
      expect(observedStatuses).toContain('loading');
      expect(observedStatuses).toContain('inferring');
      expect(workerService.getStatus()).toBe('ready');

      workerService.burn();

      expect(terminateCalls).toBe(1);
      expect(workerService.isModelLoaded()).toBe(false);
      expect(workerService.getStatus()).toBe('terminated');
      expect(outboundMessages.map((m) => m.type)).toEqual([
        'INIT',
        'LOAD_MODEL',
        'ANALYZE_CLAUSE',
        'ABORT',
        'TERMINATE',
      ]);
      expect(outboundMessages[1]).toMatchObject({
        type: 'LOAD_MODEL',
        modelBuffer: dummyWeights.buffer,
      });

      await expect(
        workerService.analyzeClause('worker-clause-2', 'Another clause.', 'CA')
      ).rejects.toThrow(/burned and terminated/i);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('constructs 64-bit input_ids Tensor conforming to CausalLM graph specifications', () => {
    const inputIds = new BigInt64Array([1n, 200n, 205n, 2n]);
    const tensor = new ort.Tensor('int64', inputIds, [1, 4]);

    expect(tensor.type).toBe('int64');
    expect(tensor.dims).toEqual([1, 4]);
    expect(tensor.data.length).toBe(4);
  });

  it('executes simulated in-process fallback lifecycle when Web Worker is unavailable', async () => {
    expect(typeof Worker).toBe('undefined');
    expect(service.getExecutionProvider()).toBe('simulated');
    expect(service.isModelLoaded()).toBe(false);

    // Mock lightweight buffer representing exported ONNX weights
    const dummyWeights = new Uint8Array([0x08, 0x01, 0x12, 0x04, 0x6d, 0x6f, 0x63, 0x6b]);
    await service.loadModel(dummyWeights.buffer);

    expect(service.getStatus()).toBe('ready');
    expect(service.isModelLoaded()).toBe(true);

    const result = await service.analyzeClause(
      'onnx-clause-1',
      'Tenant takes premises AS-IS with all faults.',
      'CA'
    );

    expect(result.clauseId).toBe('onnx-clause-1');
    expect(result.executionProvider).toBe('simulated');
    expect(result.semanticRiskScore).toBeGreaterThanOrEqual(60);
    expect(result.unconscionabilitySeverity).toBe('High');
    expect(result.hiddenWaiversDetected).toContain('Statutory Warranty of Habitability Waiver');
    expect(result.aiCounterAmendment).toBeTruthy();

    service.burn();

    expect(service.isModelLoaded()).toBe(false);
    expect(service.getStatus()).toBe('terminated');
    await expect(
      service.analyzeClause('onnx-clause-2', 'Landlord may enter without notice.', 'CA')
    ).rejects.toThrow(/burned and terminated/i);
  });

  it('Pillar 1 Invariant: burn() unloads model weights and resets isModelLoaded to false', async () => {
    const dummyWeights = new Uint8Array([1, 2, 3, 4]);
    await service.loadModel(dummyWeights.buffer);
    expect(service.isModelLoaded()).toBe(true);

    service.burn();

    expect(service.isModelLoaded()).toBe(false);
    expect(service.getStatus()).toBe('terminated');
  });
});
