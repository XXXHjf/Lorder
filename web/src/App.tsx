import { useCallback, useEffect, useRef, useState } from 'react';
import type { WrittenExportFile } from '../../src/compiler/shared.js';
import type { LorderConfig } from '../../src/config/schema.js';
import type { MachineAuditReport, PresetRecord, PresetStore } from '../../src/presets/index.js';
import type { DoctorReport } from '../../src/runner/types.js';
import {
  activatePresetById, compileConfigToDisk, deletePresetById,
  fetchConfig, fetchDoctor, fetchPresetAudit, fetchPresets, overwritePresetById, saveConfig, savePreset,
  type ActivatePresetResponse,
} from './api.js';
import { DelegationPanel } from './components/DelegationPanel.js';
import { DoctorPanel } from './components/DoctorPanel.js';
import { PresetsPanel } from './components/PresetsPanel.js';
import { PreviewPanel } from './components/PreviewPanel.js';
import { WorkersPanel } from './components/WorkersPanel.js';
import { dictionaries, type UiLocale } from './i18n.js';

const CONSOLE_SECTIONS = ['delegation', 'presets', 'workers', 'preview', 'doctor'] as const;
type ConsoleSection = (typeof CONSOLE_SECTIONS)[number];
type PresetAction = 'change' | 'audit';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function App() {
  const [locale, setLocale] = useState<UiLocale>('en');
  const [section, setSection] = useState<ConsoleSection>('delegation');
  const [config, setConfig] = useState<LorderConfig | null>(null);
  const [configPath, setConfigPath] = useState<string>('');
  const [existsOnDisk, setExistsOnDisk] = useState<boolean>(false);
  const [dirty, setDirty] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [compiling, setCompiling] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [lastWrittenFiles, setLastWrittenFiles] = useState<WrittenExportFile[]>([]);
  const [lastOutDir, setLastOutDir] = useState<string | null>(null);
  const [doctorReport, setDoctorReport] = useState<DoctorReport | null>(null);
  const [doctorLoading, setDoctorLoading] = useState<boolean>(false);
  const [doctorError, setDoctorError] = useState<string | null>(null);
  const doctorRequestRef = useRef<AbortController | null>(null);
  const [presetStore, setPresetStore] = useState<Pick<PresetStore, 'activePresetId' | 'presets'> | null>(null);
  const [presetAudit, setPresetAudit] = useState<MachineAuditReport | null>(null);
  const [presetAction, setPresetAction] = useState<PresetAction | null>(null);

  const t = dictionaries[locale];
  const activePresetId = presetStore?.activePresetId;
  const activePreset = presetStore?.presets.find(({ id }) => id === activePresetId);
  const busy = saving || compiling || presetAction !== null;

  const loadDoctor = useCallback(async () => {
    doctorRequestRef.current?.abort();
    const controller = new AbortController();
    doctorRequestRef.current = controller;
    const { signal } = controller;
    setDoctorLoading(true);
    setDoctorError(null);
    try {
      const report = await fetchDoctor(signal);
      if (!signal.aborted) setDoctorReport(report);
    } catch (error) {
      if (!signal.aborted) setDoctorError(errorMessage(error));
    } finally {
      if (!signal.aborted) setDoctorLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setErrorBanner(null);
      const [cfgRes, presetRes] = await Promise.allSettled([fetchConfig(), fetchPresets()]);
      if (cancelled) return;

      if (cfgRes.status === 'fulfilled') {
        setConfig(cfgRes.value.config);
        setConfigPath(cfgRes.value.configPath);
        setExistsOnDisk(cfgRes.value.exists);
        setLocale(cfgRes.value.config.ruleLanguage);
      } else {
        setErrorBanner(errorMessage(cfgRes.reason));
      }

      if (presetRes.status === 'fulfilled') {
        setPresetStore(presetRes.value);
        setPresetAudit(presetRes.value.audit);
      } else if (cfgRes.status === 'fulfilled') {
        setErrorBanner(errorMessage(presetRes.reason));
      }
      setLoading(false);
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadDoctor();
    return () => doctorRequestRef.current?.abort();
  }, [loadDoctor]);

  function updateConfig(next: LorderConfig) {
    setConfig(next);
    setDirty(true);
    setErrorBanner(null);
    setNoticeBanner(null);
  }

  async function handleSaveOnly() {
    if (!config) return;
    setSaving(true);
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const saved = await saveConfig(config);
      setConfig(saved.config);
      setConfigPath(saved.configPath);
      setExistsOnDisk(true);
      setDirty(false);
      setNoticeBanner(t.messages.savedOk);
      await handleRefreshPresetAudit();
    } catch (error) {
      setErrorBanner(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleCompile() {
    if (!config) return;
    setCompiling(true);
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const compiled = await compileConfigToDisk(config);
      setConfig(compiled.config);
      setExistsOnDisk(true);
      setDirty(false);
      setLastWrittenFiles(compiled.files);
      setLastOutDir(compiled.outDir);
      setNoticeBanner(`${t.messages.compiledOk} (${compiled.files.length})`);
      await handleRefreshPresetAudit();
    } catch (error) {
      setErrorBanner(errorMessage(error));
    } finally {
      setCompiling(false);
    }
  }

  async function runPresetAction(action: PresetAction, run: () => Promise<void>) {
    setPresetAction(action);
    setErrorBanner(null);
    if (action === 'change') setNoticeBanner(null);
    try {
      await run();
    } catch (error) {
      setErrorBanner(errorMessage(error));
    } finally {
      setPresetAction(null);
    }
  }

  function acceptAppliedConfig(result: ActivatePresetResponse) {
    setConfig(result.config);
    setDirty(false);
    setExistsOnDisk(true);
    setPresetAudit(result.audit);
    setLastWrittenFiles([]);
    setLastOutDir(null);
  }

  function handleOverwritePreset() {
    if (!activePreset || !config || busy) return;
    return runPresetAction('change', async () => {
      const result = await overwritePresetById(activePreset.id, config, activePreset.updatedAt);
      acceptAppliedConfig(result);
      setPresetStore(result.store);
      setNoticeBanner(t.presets.overwritten(activePreset.name));
    });
  }

  function handleApplyPreset(id: string) {
    return runPresetAction('change', async () => {
      const result = await activatePresetById(id);
      acceptAppliedConfig(result);
      setLocale(result.config.ruleLanguage);
      setPresetStore((store) => store && { ...store, activePresetId: result.activePresetId });
      setNoticeBanner(dictionaries[result.config.ruleLanguage].presets.applied(result.activePresetId));
    });
  }

  function handleSavePreset(preset: PresetRecord) {
    return runPresetAction('change', async () => {
      const { store, preset: saved } = await savePreset(preset);
      setPresetStore(store);
      setNoticeBanner(t.presets.saved(saved.id));
      setPresetAudit(await fetchPresetAudit());
    });
  }

  function handleDeletePreset(id: string) {
    return runPresetAction('change', async () => {
      const { store } = await deletePresetById(id);
      setPresetStore(store);
      setNoticeBanner(t.presets.deleted(id));
    });
  }

  function handleRefreshPresetAudit() {
    return runPresetAction('audit', async () => {
      if (presetStore) {
        setPresetAudit(await fetchPresetAudit());
      } else {
        const result = await fetchPresets();
        setPresetStore(result);
        setPresetAudit(result.audit);
      }
    });
  }

  if (loading || !config) {
    return (
      <div className="app-shell">
        <div className="panel-card loading-card">
          <h1>{t.appTitle}</h1>
          <p>{errorBanner ?? t.loadingText}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <div className="brand-mark" aria-hidden="true">L</div>
          <div>
            <h1>{t.appTitle}</h1>
            <p className="muted-copy">{t.appSubtitle}</p>
          </div>
        </div>

        <div className="topbar-controls">
          <label className="project-input-field">
            <span className="sr-only">{t.projectNameLabel}</span>
            <input
              type="text"
              aria-label={t.projectNameLabel}
              value={config.projectName}
              disabled={busy}
              onChange={(event) => updateConfig({ ...config, projectName: event.currentTarget.value })}
            />
          </label>

          <div className="lang-toggle" role="group" aria-label={t.uiLangLabel}>
            <button
              type="button"
              className={`seg-btn ${locale === 'en' ? 'is-active' : ''}`}
              aria-pressed={locale === 'en'}
              onClick={() => setLocale('en')}
            >
              EN
            </button>
            <button
              type="button"
              className={`seg-btn ${locale === 'zh-CN' ? 'is-active' : ''}`}
              aria-pressed={locale === 'zh-CN'}
              onClick={() => setLocale('zh-CN')}
            >
              中文
            </button>
          </div>

          <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleSaveOnly}>
            {saving ? t.saving : t.saveOnly}
          </button>

          <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleCompile}>
            {compiling ? t.compiling : t.saveAndCompile}
          </button>

          <button type="button" className="btn btn-primary" disabled={busy || !activePreset} onClick={handleOverwritePreset}>
            {t.presets.overwrite}{activePreset && ` · ${activePreset.name}`}
          </button>
        </div>
      </header>

      <div className="status-strip">
        <span className="mono-path">
          <strong>{t.configPathLabel}:</strong> {configPath || 'lorder.config.json'}
        </span>
        <div className="status-strip-pills">
          <span className={`status-pill ${dirty ? 'status-pill--custom' : 'status-pill--ready'}`}>
            {dirty ? t.unsavedChanges : existsOnDisk ? t.syncedOnDisk : t.notInitializedYet}
          </span>
          <span className={`status-pill ${activePresetId ? 'status-pill--active' : 'status-pill--missing'}`}>
            {activePresetId ? t.presets.activeStatus(activePresetId) : presetStore ? t.presets.noActive : t.presets.unavailable}
          </span>
        </div>
      </div>

      {errorBanner && (
        <div className="banner banner--error" role="alert">
          {errorBanner}
        </div>
      )}
      {noticeBanner && (
        <div className="banner banner--success" role="status">
          {noticeBanner}
        </div>
      )}

      <nav className="section-nav" aria-label={t.navAriaLabel}>
        {CONSOLE_SECTIONS.map((item) => (
          <button
            key={item}
            type="button"
            className={`nav-btn ${section === item ? 'is-active' : ''}`}
            aria-current={section === item ? 'page' : undefined}
            disabled={presetAction !== null}
            onClick={() => setSection(item)}
          >
            {t.sections[item]}
          </button>
        ))}
      </nav>

      <main className="main-content" inert={busy && section !== 'presets'}>
        {section === 'delegation' && (
          <DelegationPanel config={config} t={t} onChange={updateConfig} />
        )}
        {section === 'presets' && (
          <PresetsPanel
            config={config}
            store={presetStore}
            audit={presetAudit}
            busy={busy}
            checking={presetAction === 'audit'}
            dirty={dirty}
            t={t}
            onApply={handleApplyPreset}
            onDelete={handleDeletePreset}
            onSave={handleSavePreset}
            onRefresh={handleRefreshPresetAudit}
          />
        )}
        {section === 'workers' && (
          <WorkersPanel config={config} t={t} onChange={updateConfig} />
        )}
        {section === 'preview' && (
          <PreviewPanel
            config={config}
            t={t}
            compiling={compiling}
            lastWrittenFiles={lastWrittenFiles}
            lastOutDir={lastOutDir}
            onChange={updateConfig}
            onCompile={handleCompile}
          />
        )}
        {section === 'doctor' && (
          <DoctorPanel
            report={doctorReport}
            loading={doctorLoading}
            error={doctorError}
            t={t}
            onRefresh={() => {
              void loadDoctor();
            }}
          />
        )}
      </main>
    </div>
  );
}
