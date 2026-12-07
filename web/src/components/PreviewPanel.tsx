import { useMemo, useRef, useState } from 'react';
import { compileConfig } from '../../../src/compiler/compile.js';
import type { WrittenExportFile } from '../../../src/compiler/shared.js';
import {
  HOST_TARGETS,
  RULE_LANGUAGES,
  type HostTarget,
  type LorderConfig,
  type RuleLanguage,
} from '../../../src/config/schema.js';
import type { UiDictionary } from '../i18n.js';

interface PreviewPanelProps {
  config: LorderConfig;
  t: UiDictionary;
  compiling: boolean;
  lastWrittenFiles: WrittenExportFile[];
  lastOutDir: string | null;
  onChange: (next: LorderConfig) => void;
  onCompile: () => void;
}

export function PreviewPanel({
  config,
  t,
  compiling,
  lastWrittenFiles,
  lastOutDir,
  onChange,
  onCompile,
}: PreviewPanelProps) {
  const [selectedHost, setSelectedHost] = useState<HostTarget>(config.export.hosts[0] ?? 'antigravity');
  const [selectedFileByHost, setSelectedFileByHost] = useState<Partial<Record<HostTarget, string>>>({});
  const tabRefs = useRef<Partial<Record<HostTarget, HTMLButtonElement | null>>>({});

  const compiledFiles = useMemo(() => compileConfig(config), [config]);
  const activeHost = config.export.hosts.includes(selectedHost)
    ? selectedHost
    : (config.export.hosts[0] ?? 'antigravity');

  const hostFiles = compiledFiles.filter((file) => file.host === activeHost);
  const currentFilePath = selectedFileByHost[activeHost];
  const defaultHostFile =
    hostFiles.find((file) => !file.relativePath.endsWith('plugin.json')) ?? hostFiles[0];
  const activeFile = hostFiles.find((file) => file.relativePath === currentFilePath) ?? defaultHostFile;

  function toggleHost(host: HostTarget) {
    const exists = config.export.hosts.includes(host);
    if (exists && config.export.hosts.length === 1) return;
    const nextHosts = exists
      ? config.export.hosts.filter((item) => item !== host)
      : HOST_TARGETS.filter((item) => item === host || config.export.hosts.includes(item));
    onChange({
      ...config,
      export: { ...config.export, hosts: nextHosts },
    });
    if (!exists) setSelectedHost(host);
  }

  function handleTabKeyDown(hostIndex: number, key: string) {
    const enabledHosts = config.export.hosts;
    if (enabledHosts.length <= 1) return;
    let nextIndex = hostIndex;
    if (key === 'ArrowRight') nextIndex = (hostIndex + 1) % enabledHosts.length;
    else if (key === 'ArrowLeft') nextIndex = (hostIndex - 1 + enabledHosts.length) % enabledHosts.length;
    else if (key === 'Home') nextIndex = 0;
    else if (key === 'End') nextIndex = enabledHosts.length - 1;
    else return;

    const nextHost = enabledHosts[nextIndex];
    setSelectedHost(nextHost);
    const targetButton = tabRefs.current[nextHost];
    targetButton?.focus();
    targetButton?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  return (
    <section className="panel-stack" aria-labelledby="preview-heading">
      <div className="panel-card">
        <div className="panel-header-row">
          <div>
            <h2 id="preview-heading">{t.preview.heading}</h2>
            <p className="muted-copy">{t.preview.lead}</p>
          </div>
          <button type="button" className="btn btn-primary" disabled={compiling} onClick={onCompile}>
            {compiling ? t.compiling : t.preview.compileNow}
          </button>
        </div>

        <div className="preview-controls">
          <label className="inline-select-field">
            <span className="field-label">{t.preview.ruleLanguageLabel}</span>
            <select
              value={config.ruleLanguage}
              onChange={(event) =>
                onChange({ ...config, ruleLanguage: event.currentTarget.value as RuleLanguage })
              }
            >
              {RULE_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {t.preview.ruleLanguages[lang]}
                </option>
              ))}
            </select>
          </label>

          <div className="host-checkbox-group">
            <span className="field-label">{t.preview.exportHostsLabel}</span>
            <div className="host-checks">
              {HOST_TARGETS.map((host) => {
                const checked = config.export.hosts.includes(host);
                return (
                  <label key={host} className="check-pill">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={checked && config.export.hosts.length === 1}
                      onChange={() => toggleHost(host)}
                    />
                    <span>{t.preview.hosts[host]}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="tabs-container">
          <div
            className="tablist-row"
            role="tablist"
            aria-label={t.preview.hostTablistLabel}
            {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
          >
            {config.export.hosts.map((host, index) => {
              const selected = host === activeHost;
              return (
                <button
                  key={host}
                  ref={(node) => {
                    tabRefs.current[host] = node;
                  }}
                  type="button"
                  id={`host-tab-${host}`}
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  {...(selected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
                  className="host-tab"
                  onClick={() => setSelectedHost(host)}
                  onKeyDown={(event) => handleTabKeyDown(index, event.key)}
                >
                  {t.preview.hosts[host]}
                </button>
              );
            })}
          </div>

          {config.export.hosts.map((host) => {
            const selected = host === activeHost;
            return (
              <div
                key={host}
                role="tabpanel"
                aria-labelledby={`host-tab-${host}`}
                hidden={!selected}
                tabIndex={selected ? 0 : undefined}
              >
                {selected && (
                  <div className="tab-panel-inner">
                    <div className="file-pills">
                      {hostFiles.map((file) => {
                        const isSelectedFile = file.relativePath === activeFile?.relativePath;
                        return (
                          <button
                            key={file.relativePath}
                            type="button"
                            className={`file-pill ${isSelectedFile ? 'is-active' : ''}`}
                            onClick={() =>
                              setSelectedFileByHost((prev) => ({ ...prev, [host]: file.relativePath }))
                            }
                          >
                            {file.relativePath}
                          </button>
                        );
                      })}
                    </div>

                    {activeFile ? (
                      <pre className="code-preview" data-testid="compiled-preview-code">
                        <code>{activeFile.content}</code>
                      </pre>
                    ) : (
                      <p className="muted-copy">{t.preview.emptyPreview}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {lastWrittenFiles.length > 0 && (
        <div className="panel-card">
          <h3>{t.preview.lastWrittenTitle}</h3>
          {lastOutDir && <div className="mono-path">{lastOutDir}</div>}
          <ul className="written-list">
            {lastWrittenFiles.map((file) => (
              <li key={file.relativePath}>
                <code>{file.relativePath}</code>
                <span className="muted-copy">
                  {file.bytes} {t.preview.bytesUnit}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
