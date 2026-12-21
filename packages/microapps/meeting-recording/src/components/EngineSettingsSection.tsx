/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 转写引擎设置面板 —— 引擎选择 + 模型管理 + 下载进度。
 *
 * 放在录音设置弹窗的「更多设置」里：模型管理的使用场景高度集中在
 * 「我要用哪个模型转写」这一个动作上，与录音设置同处是最高频路径。
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Progress, Radio, Tag } from '@arco-design/web-react';
import type { LocalAsrDownloadProgress, LocalAsrModel, LocalAsrModelTier } from '@common/types/localAsr';
import styles from './EngineSettingsSection.module.css';

/** 档位顺序 —— 与后端 `ModelTier::ALL` 一致。 */
const TIER_ORDER: LocalAsrModelTier[] = ['default', 'fast', 'high-accuracy', 'dialect', 'multilingual'];

export type EngineSettingsSectionProps = {
  engine: 'remote' | 'local';
  models: LocalAsrModel[];
  runtimeInstalled: boolean;
  runtimeDownloading: boolean;
  selectedModelId: string;
  polishEnabled: boolean;
  /** catalog id → 下载进度。 */
  progress: Record<string, LocalAsrDownloadProgress>;
  onEngineChange: (engine: 'remote' | 'local') => void;
  onModelSelect: (modelId: string) => void;
  onPolishEnabledChange: (enabled: boolean) => void;
  onDownloadModel: (modelId: string) => void;
  onDownloadRuntime: () => void;
};

/** 字节数 → 可读体积。 */
const formatSize = (bytes: number): string => {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
};

const EngineSettingsSection: React.FC<EngineSettingsSectionProps> = ({
  engine,
  models,
  runtimeInstalled,
  runtimeDownloading,
  selectedModelId,
  polishEnabled,
  progress,
  onEngineChange,
  onModelSelect,
  onPolishEnabledChange,
  onDownloadModel,
  onDownloadRuntime,
}) => {
  const { t } = useTranslation();

  const grouped = useMemo(() => {
    return TIER_ORDER.map((tier) => ({
      tier,
      items: models.filter((m) => m.tier === tier),
    })).filter((group) => group.items.length > 0);
  }, [models]);

  return (
    <div className={styles.section}>
      <p className={styles.sectionTitle}>{t('meeting-recording.settings.engineLabel', { defaultValue: '转写引擎' })}</p>

      <Radio.Group
        value={engine}
        onChange={(value) => onEngineChange(value as 'remote' | 'local')}
        aria-label={t('meeting-recording.settings.engineLabel', { defaultValue: '转写引擎' })}
      >
        <Radio value='remote'>{t('meeting-recording.settings.engineRemote', { defaultValue: '远程接口' })}</Radio>
        <Radio value='local'>{t('meeting-recording.settings.engineLocal', { defaultValue: '本地转写' })}</Radio>
      </Radio.Group>

      {engine === 'local' ? (
        <div className={styles.localPanel}>
          <div className={styles.runtimeRow}>
            <span className={styles.runtimeLabel}>
              {t('meeting-recording.settings.runtimeLabel', { defaultValue: '转写引擎运行时' })}
            </span>
            {runtimeInstalled ? (
              <Tag color='green' size='small'>
                {t('meeting-recording.settings.runtimeReady', { defaultValue: '已安装' })}
              </Tag>
            ) : runtimeDownloading ? (
              <span className={styles.runtimeHint}>
                {t('meeting-recording.settings.runtimeDownloading', { defaultValue: '下载中…' })}
              </span>
            ) : (
              <Button size='mini' onClick={onDownloadRuntime}>
                {t('meeting-recording.settings.runtimeInstall', { defaultValue: '安装' })}
              </Button>
            )}
          </div>

          <p className={styles.modelLabel}>
            {t('meeting-recording.settings.modelLabel', { defaultValue: '选择模型' })}
          </p>

          {grouped.map((group) => (
            <div key={group.tier} className={styles.tierGroup}>
              <span className={styles.tierLabel}>
                {t(`meeting-recording.settings.tier.${group.tier}`, { defaultValue: group.tier })}
              </span>
              {group.items.map((model) => {
                const download = progress[model.model_id];
                const downloading = !!download && (download.status === 'downloading' || download.status === 'pending');
                const percent =
                  download && download.total_bytes > 0
                    ? Math.round((download.downloaded_bytes / download.total_bytes) * 100)
                    : 0;
                return (
                  <div
                    key={model.model_id}
                    className={`${styles.modelRow} ${selectedModelId === model.model_id ? styles.modelRowActive : ''}`}
                  >
                    <Radio
                      checked={selectedModelId === model.model_id}
                      disabled={!model.installed}
                      onChange={() => onModelSelect(model.model_id)}
                    >
                      <span className={styles.modelName}>{model.display_name}</span>
                    </Radio>
                    <span className={styles.modelDescription}>{model.description}</span>
                    <span className={styles.modelSize}>{formatSize(model.size_bytes)}</span>
                    {model.installed ? (
                      <Tag color='green' size='small'>
                        {t('meeting-recording.settings.modelReady', { defaultValue: '已就绪' })}
                      </Tag>
                    ) : downloading ? (
                      <div className={styles.progressCell} data-testid={`asr-download-${model.model_id}`}>
                        <Progress percent={percent} size='small' />
                      </div>
                    ) : (
                      <Button
                        size='mini'
                        onClick={() => onDownloadModel(model.model_id)}
                        data-testid={`asr-download-button-${model.model_id}`}
                      >
                        {t('meeting-recording.settings.modelDownload', { defaultValue: '下载' })}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}

          <div className={styles.polishRow}>
            <Checkbox checked={polishEnabled} onChange={(checked) => onPolishEnabledChange(checked)}>
              {t('meeting-recording.settings.polishLabel', {
                defaultValue: '用 AI 整理为标准中文（方言口语 → 书面中文）',
              })}
            </Checkbox>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default EngineSettingsSection;
