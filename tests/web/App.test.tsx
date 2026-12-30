// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultConfig, DELEGATION_PRESETS, MODEL_PRESETS } from '../../src/config/presets.js';
import type { MachineAuditReport, PresetRecord, PresetStore } from '../../src/presets/index.js';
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
      antigravity: { id: 'antigravity', available: true, executable: 'agy', source: 'home', version: 'agy 1.0.0', details: 'OK' },
      custom: { id: 'custom', available: false, executable: null, source: 'missing', version: null, details: 'Missing' },
    },
    checkedAt: '2026-12-07T12:00:00.000Z',
  };
}

function createMockAudit(activePresetId: string | null, ok = true): MachineAuditReport {
  const observed = {
    antigravityPlugins: { 'codex-commander': false, lorder: activePresetId === 'daily' },
    codexConfig: { model: 'gpt-5.4', model_reasoning_effort: 'high' },
    codexAgentsMd: { hasMarker: true, hasDelegationRules: false, hasWorkerBoundary: true, hasLegacyWorkerBoundary: false },
    lorderWorkerSkill: { codex: false, antigravityManifest: activePresetId === 'daily' },
    globalWorker: 'codex',
    projectWorker: 'codex',
  };
  return {
    ok,
    activePresetId,
    checkedAt: '2026-12-07T12:00:00.000Z',
    observed,
    checks: [
      { id: 'antigravityPlugins', label: 'Antigravity plugin enablement', ok: true, expected: 'At most one enabled plugin', actual: observed.antigravityPlugins },
      { id: 'codexConfig', label: 'Codex top-level model settings', ok: true, expected: {}, actual: observed.codexConfig },
      { id: 'codexAgentsMd', label: 'Codex AGENTS.md role', ok: true, expected: 'worker', actual: observed.codexAgentsMd },
      { id: 'lorderWorkerSkill', label: 'Lorder worker skill visibility', ok: true, expected: null, actual: observed.lorderWorkerSkill },
      { id: 'activeConfigSync', label: 'Active Lorder default worker', ok: true, expected: 'codex', actual: { global: 'codex', project: 'codex' } },
      { id: 'antiRecursion', label: 'Commander and worker recursion', ok, expected: 'No self-delegation', actual: { codexDelegates: !ok } },
    ],
  };
}

describe('Lorder Web Console App', () => {
  beforeEach(() => {
    const initialConfig = createDefaultConfig();
    const daily: PresetRecord = {
      id: 'daily',
      name: 'Daily development',
      description: 'Antigravity with a Codex worker',
      commander: { host: 'antigravity', model: 'gemini-daily', effort: 'high' },
      activation: { antigravityPlugin: 'lorder', codexRole: 'worker' },
      config: { ...initialConfig, delegation: { ...initialConfig.delegation, strategy: 'strict' } },
      updatedAt: '2026-12-07T12:00:00.000Z',
    };
    const review: PresetRecord = {
      ...daily,
      id: 'review',
      name: 'Review mode',
      description: '',
      commander: { host: 'cursor', model: 'cursor-review', effort: 'xhigh' },
      activation: { antigravityPlugin: 'disabled', codexRole: 'worker' },
      config: { ...initialConfig, projectName: 'Review workspace', ruleLanguage: 'zh-CN' },
    };
    const store: PresetStore = { schemaVersion: 1, activePresetId: 'daily', presets: [daily, review] };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/config' && init?.method === 'PUT') {
        return Response.json({ config: JSON.parse(String(init.body)), configPath: '/tmp/lorder.config.json', saved: true });
      }
      if (url === '/api/presets/daily/overwrite' && init?.method === 'POST') {
        const { config } = JSON.parse(String(init.body));
        daily.config = config;
        const audit = createMockAudit(daily.id, false);
        return Response.json({ activePresetId: daily.id, config, report: { presetId: daily.id, actions: [], audit }, audit, store });
      }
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
      if (url === '/api/presets' && init?.method === 'POST') {
        const preset: PresetRecord = JSON.parse(String(init.body));
        store.presets = [...store.presets.filter(({ id }) => id !== preset.id), preset];
        return Response.json({ preset, store });
      }
      if (url === '/api/presets' && (!init?.method || init.method === 'GET')) {
        return Response.json({ ...store, presetsPath: '/tmp/presets.json', audit: createMockAudit(store.activePresetId) });
      }
      if (url === '/api/presets/audit') {
        return Response.json(createMockAudit(store.activePresetId, false));
      }
      if (url === '/api/presets/review/activate' && init?.method === 'POST') {
        store.activePresetId = review.id;
        const audit = createMockAudit(review.id);
        return Response.json({ activePresetId: review.id, config: review.config, report: { presetId: review.id, actions: [], audit }, audit });
      }
      if (url.startsWith('/api/presets/') && init?.method === 'DELETE') {
        const id = url.slice('/api/presets/'.length);
        store.presets = store.presets.filter((preset) => preset.id !== id);
        return Response.json({ deleted: true, store });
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

  it('opens the editor while environment diagnostics are pending', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    const doctor = Promise.withResolvers<Response>();
    fetchMock.mockImplementation((url, init) => url === '/api/doctor' ? doctor.promise : original(url, init));

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Delegation strategy' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Environment Doctor' }));
    expect(screen.getByRole('button', { name: 'Checking...' })).toBeDisabled();

    doctor.resolve(Response.json(createMockDoctor()));
    expect(await screen.findByText('codex-cli 0.173.0')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Re-run check' })).toBeEnabled();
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
    expect(screen.getByRole('heading', { name: 'Antigravity CLI (agy)' })).toBeInTheDocument();
    expect(screen.getByTestId('antigravity-default-model')).toHaveValue(createDefaultConfig().workers.antigravity.defaultModel);

    const codexWorker = screen.getByRole('heading', { name: 'OpenAI Codex CLI' }).closest('article')!;
    const codexModelPreset = within(codexWorker).getByRole('combobox', { name: 'Default model (Preset)' });
    const codexModelInput = screen.getByTestId<HTMLInputElement>('codex-default-model');
    const initialModel = createDefaultConfig().workers.codex.defaultModel;
    await user.selectOptions(codexModelPreset, 'Custom input...');
    expect(codexModelInput).toHaveFocus();
    expect(codexModelInput).toHaveValue(initialModel);
    expect(codexModelInput.selectionStart).toBe(0);
    expect(codexModelInput.selectionEnd).toBe(initialModel.length);
    await user.keyboard('custom-model-2026');
    expect(codexModelInput).toHaveValue('custom-model-2026');
    expect(codexModelPreset).toHaveDisplayValue('Custom input...');

    await user.click(screen.getByRole('button', { name: '4-Host Preview & Compile' }));
    await waitFor(() => {
      expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('custom-model-2026');
    });
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    await user.click(screen.getByRole('tab', { name: 'Codex' }));
    expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('custom-model-2026');
    await user.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('<!-- LORDER:START -->');
    await user.click(screen.getByRole('tab', { name: 'Cursor' }));
    expect(screen.getByTestId('compiled-preview-code')).toHaveTextContent('alwaysApply: true');

    // Open Doctor tab and verify real report rendering
    await user.click(screen.getByRole('button', { name: 'Environment Doctor' }));
    expect(screen.getByText('codex-cli 0.173.0')).toBeInTheDocument();
    const antigravity = screen.getByRole('heading', { name: 'Antigravity CLI (agy)' }).closest('article')!;
    expect(within(antigravity).getByText('agy 1.0.0')).toBeInTheDocument();
    expect(within(antigravity).getByText('Home directory')).toBeInTheDocument();
    expect(screen.getAllByText('Not ready')).toHaveLength(2);
  });

  it('overwrites the named active preset directly and updates the card and audit', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Adaptive' }));
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Edited project' } });
    await user.click(screen.getByRole('button', { name: '中文' }));
    await user.click(screen.getByRole('button', { name: '覆盖预设 · Daily development' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已覆盖并应用预设「Daily development」。');
    const config = createDefaultConfig();
    config.projectName = 'Edited project';
    config.delegation.strategy = 'adaptive';
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([
      ['/api/presets/daily/overwrite', expect.objectContaining({ body: JSON.stringify({ config, updatedAt: '2026-12-07T12:00:00.000Z' }) })],
    ]);
    expect(screen.getByText('已与磁盘同步')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '预设' }));
    expect(within(screen.getByRole('article', { name: 'Daily development' })).getByText('按任务性质')).toBeInTheDocument();
    expect(screen.getAllByText('需处理')).toHaveLength(2);
  });

  it('disables overwrite during the request and keeps the draft on failure', async () => {
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Overwrite preset · Daily development' });
    const project = screen.getByLabelText('Project name');
    fireEvent.change(project, { target: { value: 'My edits' } });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'Overwrite failed' }, { status: 409 }));
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(project).toBeDisabled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Overwrite failed');
    expect(project).toHaveValue('My edits');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(button).toBeEnabled();
  });

  it('keeps overwrite disabled with no active preset', async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (url !== '/api/presets') return response;
      return Response.json({ ...await response.json(), activePresetId: null, audit: createMockAudit(null) });
    });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Overwrite preset' })).toBeDisabled();
  });

  it.each(['Save project draft', 'Save & compile draft'])('refreshes the audit without applying changes on %s', async (name) => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name }));
    expect(await screen.findByRole('status')).toHaveTextContent('Changes have not been applied to the preset.');
    await user.click(screen.getByRole('button', { name: 'Presets' }));
    expect(screen.getAllByText('Needs attention')).toHaveLength(2);
  });

  it('shows saved presets and applies a preset to the editor and active status', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Active preset: daily')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Unsaved edit' } });
    await user.click(screen.getByRole('button', { name: 'Presets' }));

    const daily = within(screen.getByRole('article', { name: 'Daily development' }));
    const review = within(screen.getByRole('article', { name: 'Review mode' }));
    expect(daily.getByText('Active')).toBeInTheDocument();
    expect(daily.getByText('Antigravity · gemini-daily · high')).toBeInTheDocument();
    const workerModel = createDefaultConfig().workers.codex;
    expect(daily.getByText(`OpenAI Codex CLI · ${workerModel.defaultModel} · ${workerModel.defaultEffort}`)).toBeInTheDocument();
    expect(daily.getByText(/L2 · Balanced/)).toBeInTheDocument();
    expect(daily.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(review.getByRole('button', { name: 'Delete' })).toBeEnabled();

    await user.click(review.getByRole('button', { name: 'Apply preset' }));
    expect(await screen.findByText('当前预设：review')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '项目名称' })).toHaveValue('Review workspace');
    expect(screen.getByText('已与磁盘同步')).toBeInTheDocument();
    expect(screen.queryByText('有未保存改动')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('已应用预设 review。');
    expect(review.getByText('已激活')).toBeInTheDocument();
    expect(review.getByRole('button', { name: '删除' })).toBeDisabled();
    expect(daily.getByRole('button', { name: '删除' })).toBeEnabled();
  });

  it('keeps the active preset and the draft when activation rolls back', async () => {
    const user = userEvent.setup();
    render(<App />);
    const project = await screen.findByRole('textbox', { name: 'Project name' });
    fireEvent.change(project, { target: { value: 'Unsaved edit' } });
    await user.click(screen.getByRole('button', { name: 'Presets' }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'Preset activation rolled back.' }, { status: 409 }));
    const review = within(screen.getByRole('article', { name: 'Review mode' }));
    await user.click(review.getByRole('button', { name: 'Apply preset' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Preset activation rolled back.');
    expect(screen.getByText('Active preset: daily')).toBeInTheDocument();
    expect(project).toHaveValue('Unsaved edit');
    expect(review.getByRole('button', { name: 'Delete' })).toBeEnabled();
  });

  it('saves inherited Codex settings by default and applies only explicit commander choices', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (url !== '/api/config') return response;
      const settings = await response.json();
      settings.config.defaultWorker = 'antigravity';
      return Response.json(settings);
    });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Presets' }));
    const form = within(screen.getByRole('form', { name: 'Save current configuration as a preset' }));
    expect(form.getByLabelText('Commander host')).toHaveValue('codex');
    expect(form.getByLabelText('Commander reasoning effort')).toHaveValue('');
    await user.type(form.getByLabelText('Preset ID'), 'inherit');
    await user.type(form.getByLabelText('Preset name'), 'Inherit');
    const save = form.getByRole('button', { name: 'Save preset' });
    await user.click(save);
    const posted = () => fetchMock.mock.calls.filter(([url, init]) => url === '/api/presets' && init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(posted()[0].commander).toEqual({ host: 'codex' });
    expect(posted()[0].activation).toEqual({ antigravityPlugin: 'disabled', codexRole: 'commander' });
    expect(await screen.findByText(/Codex · Keep current setting/)).toBeInTheDocument();
    expect(save).toBeDisabled();
    expect(form.getByText(/ID already exists.*Overwrite preset/)).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form'));
    expect(posted()).toHaveLength(1);
    await user.type(form.getByLabelText('Preset ID'), '-explicit');
    await user.type(form.getByLabelText('Commander model'), 'my-model');
    await user.selectOptions(form.getByLabelText('Commander reasoning effort'), 'high');
    await user.click(save);
    expect(posted()[1].activation).toMatchObject({ codexConfigModel: 'my-model', codexConfigEffort: 'high' });
  });

  it('renders all six audit checks and replaces the audit on recheck', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Presets' }));

    const audit = within(screen.getByRole('region', { name: 'Machine audit' }));
    expect(audit.getAllByRole('listitem')).toHaveLength(6);
    for (const name of [
      'Antigravity plugins', 'Codex model settings', 'Codex AGENTS.md role', 'Lorder worker skill',
      'Active configuration sync', 'Delegation recursion',
    ]) {
      expect(audit.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(audit.getAllByText('Passed')).toHaveLength(7);
    expect(audit.getByText('No self-delegation')).toBeInTheDocument();

    await user.click(audit.getByRole('button', { name: 'Re-run machine audit' }));
    expect(await audit.findAllByText('Needs attention')).toHaveLength(2);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/presets/audit', expect.any(Object));
  });

  it('derives role settings, blocks self-delegation, and refreshes audit and list after saving or deleting', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Presets' }));

    const form = within(screen.getByRole('form', { name: 'Save current configuration as a preset' }));
    const host = form.getByLabelText('Commander host');
    expect(host).toHaveValue('antigravity');
    expect(form.getByLabelText('Antigravity plugin')).toHaveValue('lorder');
    expect(form.getByLabelText('Codex role')).toHaveValue('worker');
    await user.selectOptions(form.getByLabelText('Antigravity plugin'), 'legacy-codex-commander');
    await user.selectOptions(host, 'codex');
    expect(form.getByLabelText('Antigravity plugin')).toHaveValue('disabled');
    expect(form.getByLabelText('Antigravity plugin')).toBeDisabled();
    expect(form.getByLabelText('Codex role')).toHaveValue('commander');
    expect(form.getByLabelText('Codex role')).toBeDisabled();
    expect(form.getByRole('alert')).toHaveTextContent('Select a commander host that differs from the default worker.');
    expect(form.getByRole('button', { name: 'Save preset' })).toBeDisabled();

    await user.selectOptions(host, 'claude-code');
    expect(form.getByLabelText('Codex role')).toHaveValue('none');
    await user.selectOptions(form.getByLabelText('Codex role'), 'worker');
    await user.selectOptions(host, 'cursor');
    expect(form.getByLabelText('Codex role')).toHaveValue('none');
    expect(form.queryByRole('alert')).not.toBeInTheDocument();
    await user.type(form.getByLabelText('Preset ID'), 'my-preset');
    await user.type(form.getByLabelText('Preset name'), 'My preset');
    await user.type(form.getByLabelText('Commander model'), 'cursor-model');
    await user.selectOptions(form.getByLabelText('Commander reasoning effort'), 'medium');
    await user.type(form.getByLabelText('Codex model override (optional)'), 'codex-worker-model');
    await user.selectOptions(form.getByLabelText('Codex reasoning effort override (optional)'), 'high');
    await user.click(form.getByRole('button', { name: 'Save preset' }));

    const card = await screen.findByRole('article', { name: 'My preset' });
    expect(within(card).getByText('Cursor · cursor-model · medium')).toBeInTheDocument();
    const post = vi.mocked(fetch).mock.calls.find(([url, init]) => url === '/api/presets' && init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      id: 'my-preset',
      commander: { host: 'cursor', model: 'cursor-model', effort: 'medium' },
      activation: { antigravityPlugin: 'disabled', codexRole: 'none', codexConfigModel: 'codex-worker-model', codexConfigEffort: 'high' },
      config: createDefaultConfig(),
    });
    expect(await screen.findAllByText('Needs attention')).toHaveLength(2);

    await user.click(within(card).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Deleted preset my-preset.');
  });

  it('keeps the configuration usable when the preset list fails to load', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const defaultFetch = fetchMock.getMockImplementation()!;
    let failPresetList = true;
    fetchMock.mockImplementation((input, init) => {
      if (input === '/api/presets' && failPresetList) {
        failPresetList = false;
        return Promise.resolve(Response.json({ error: 'Cannot read preset store' }, { status: 500 }));
      }
      return defaultFetch(input, init);
    });

    render(<App />);
    expect(await screen.findByTestId('delegation-level-badge')).toHaveTextContent('L2');
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot read preset store');
    await user.click(screen.getByRole('button', { name: 'Presets' }));
    await user.click(screen.getByRole('button', { name: 'Re-run machine audit' }));
    expect(await screen.findByRole('article', { name: 'Daily development' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
