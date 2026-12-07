import { useCallback, useEffect, useState } from 'react';
import type { WrittenExportFile } from '../../src/compiler/shared.js';
import type { LorderConfig } from '../../src/config/schema.js';
import type { DoctorReport } from '../../src/runner/types.js';
import { compileConfigToDisk, fetchConfig, fetchDoctor, saveConfig } from './api.js';
import { DelegationPanel } from './components/DelegationPanel.js';
import { DoctorPanel } from './components/DoctorPanel.js';
import { PreviewPanel } from './components/PreviewPanel.js';
import { WorkersPanel } from './components/WorkersPanel.js';
import { dictionaries, type UiLocale } from './i18n.js';

type ConsoleSection = 'delegation' | 'workers' | 'preview' | 'doctor';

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

  const t = dictionaries[locale];

  const loadDoctor = useCallback(async () => {
    setDoctorLoading(true);
    setDoctorError(null);
    try {
      const report = await fetchDoctor();
      setDoctorReport(report);
    } catch (error) {
      setDoctorError(error instanceof Error ? error.message : t.messages.doctorFailed);
    } finally {
      setDoctorLoading(false);
    }
  }, [t.messages.doctorFailed]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setErrorBanner(null);
      try {
        const [cfgRes, docRes] = await Promise.allSettled([fetchConfig(), fetchDoctor()]);
        if (cancelled) return;

        if (cfgRes.status === 'fulfilled') {
          setConfig(cfgRes.value.config);
          setConfigPath(cfgRes.value.configPath);
          setExistsOnDisk(cfgRes.value.exists);
          setLocale(cfgRes.value.config.ruleLanguage);
        } else {
          setErrorBanner(cfgRes.reason instanceof Error ? cfgRes.reason.message : String(cfgRes.reason));
        }

        if (docRes.status === 'fulfilled') {
          setDoctorReport(docRes.value);
        } else {
          setDoctorError(docRes.reason instanceof Error ? docRes.reason.message : String(docRes.reason));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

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
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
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
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : String(error));
    } finally {
      setCompiling(false);
    }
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

          <button type="button" className="btn btn-secondary" disabled={saving || compiling} onClick={handleSaveOnly}>
            {saving ? t.saving : t.saveOnly}
          </button>

          <button type="button" className="btn btn-primary" disabled={saving || compiling} onClick={handleCompile}>
            {compiling ? t.compiling : t.saveAndCompile}
          </button>
        </div>
      </header>

      <div className="status-strip">
        <span className="mono-path">
          <strong>{t.configPathLabel}:</strong> {configPath || 'lorder.config.json'}
        </span>
        <span className={`status-pill ${dirty ? 'status-pill--custom' : 'status-pill--ready'}`}>
          {dirty ? t.unsavedChanges : existsOnDisk ? t.syncedOnDisk : t.notInitializedYet}
        </span>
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
        {(['delegation', 'workers', 'preview', 'doctor'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`nav-btn ${section === item ? 'is-active' : ''}`}
            aria-current={section === item ? 'page' : undefined}
            onClick={() => setSection(item)}
          >
            {t.sections[item]}
          </button>
        ))}
      </nav>

      <main className="main-content">
        {section === 'delegation' && (
          <DelegationPanel config={config} t={t} onChange={updateConfig} />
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
