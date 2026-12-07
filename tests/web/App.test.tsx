// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultConfig, DELEGATION_PRESETS, MODEL_PRESETS } from '../../src/config/presets.js';
import type { DoctorReport } from '../../src/runner/types.js';
import { App } from '../../web/src/App.js';

function createMockDoctor(): DoctorReport {
  return {
    platform: 'win32',
    arch: 'x64',
    node: { id: 'node', available: true, executable: 'node', source: 'configured', version: 'v26.13.1', details: 'OK' },
    git: { id: 'git', available: true, executable: 'git', source: 'path', version: 'git version 2.56.1', details: 'OK' },
    workers: {
      codex: { id: 'codex', available: true, executable: 'codex.exe', source: 'localappdata', version: 'codex-cli 0.173.0', details: 'OK' },
      'claude-code': { id: 'claude-code', available: false, executable: null, source: 'missing', version: null, details: 'Missing' },
      custom: { id: 'custom', available: false, executable: null, source: 'missing', version: null, details: 'Missing' },
    },
    checkedAt: '2026-12-07T12:00:00.000Z',
  };
}

describe('Lorder Web Console App', () => {
  beforeEach(() => {
    const initialConfig = createDefaultConfig();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/config' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            config: initialConfig,
            configPath: '/tmp/lorder.config.json',
            exists: true,
            presets: DELEGATION_PRESETS,
            modelPresets: MODEL_PRESETS,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/doctor') {
        return new Response(JSON.stringify(createMockDoctor()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/compile' && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({ config: parsed, outDir: '/tmp/exports', files: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('couples L1-L4 presets, switches to custom on single edits, switches EN/中文, and accepts custom models', async () => {
    const user = userEvent.setup();
    render(<App />);

    const levelBadge = await screen.findByTestId('delegation-level-badge');
    expect(levelBadge).toHaveTextContent('L2');

    // Drag/change range slider to L4 (4)
    const slider = screen.getByLabelText('Delegation preset level');
    fireEvent.change(slider, { target: { value: '4' } });
    expect(screen.getByTestId('delegation-level-badge')).toHaveTextContent('L4');

    // Direct max edit threshold should update to 0 for L4
    const maxEditInput = screen.getByLabelText('Max direct Commander edit (lines)') as HTMLInputElement;
    expect(maxEditInput.value).toBe('0');

    // Edit one threshold -> switches level to Custom
    fireEvent.change(maxEditInput, { target: { value: '15' } });
    expect(screen.getByTestId('delegation-level-badge')).toHaveTextContent('Custom');

    // Switch language to Chinese in top-right toggle
    await user.click(screen.getByRole('button', { name: '中文' }));
    expect(screen.getByRole('heading', { name: '委派比例滑块与防偏科阈值' })).toBeInTheDocument();
    expect(screen.getByTestId('delegation-level-badge')).toHaveTextContent('Custom（自定义）');

    // Switch back to English and open Workers panel
    await user.click(screen.getByRole('button', { name: 'EN' }));
    await user.click(screen.getByRole('button', { name: 'Workers & Guardrails' }));

    const codexModelInput = screen.getByTestId('codex-default-model');
    await user.clear(codexModelInput);
    await user.type(codexModelInput, 'custom-model-2026');
    expect(codexModelInput).toHaveValue('custom-model-2026');

    // Open 3-Host Preview & verify custom model appears live in compiled output across tabs
    await user.click(screen.getByRole('button', { name: '3-Host Preview & Compile' }));
    await waitFor(() => {
      expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('custom-model-2026');
    });
    await user.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('<!-- LORDER:START -->');
    await user.click(screen.getByRole('tab', { name: 'Cursor' }));
    expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('alwaysApply: true');

    // Open Doctor tab and verify real report rendering
    await user.click(screen.getByRole('button', { name: 'Environment Doctor' }));
    expect(screen.getByText('codex-cli 0.173.0')).toBeInTheDocument();
    expect(screen.getAllByText('Not ready')).toHaveLength(2);
  });
});
