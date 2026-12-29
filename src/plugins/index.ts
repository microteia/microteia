import type { PluginRecord } from '../kernel';
import { coreAccessPlugin } from './core.access/manifest';
import { coreAuthPlugin } from './core.auth/manifest';
import { coreUiPlugin } from './core.ui/manifest';
import { coreWorkspacePlugin } from './core.workspace/manifest';
import { coreRecordsPlugin } from './core.records/manifest';
import { coreReportsPlugin } from './core.reports/manifest';
import { coreDocumentsPlugin } from './core.documents/manifest';
import { coreAutomationPlugin } from './core.automation/manifest';
import { coreAdminPlugin } from './core.admin/manifest';
import { coreTenantPlugin } from './core.tenant/manifest';
import { coreDataPlugin } from './core.data/manifest';
import { coreMarketplacePlugin } from './core.marketplace/manifest';
import { coreSettingsPlugin } from './core.settings/manifest';
import { coreI18nPlugin } from './core.i18n/manifest';
import { coreThemePlugin } from './core.theme/manifest';
import { coreLicensePlugin } from './core.license/manifest';
import { coreAssistantPlugin } from './core.assistant/manifest';
import { coreConversationsPlugin } from './core.conversations/manifest';
import { BUNDLED_LOCALE_PLUGINS } from './bundledLocales';
import { BUNDLED_THEME_PLUGINS } from './themes/systemThemes';

/**
 * Composition root dos plugins internos — o ÚNICO lugar do app que conhece a lista de plugins.
 * O Kernel recebe isto como dado; remover uma linha daqui remove a tela, o item de menu e os
 * comandos daquele módulo, sem tocar em nenhum arquivo do Kernel.
 */
export const CORE_PLUGINS: PluginRecord[] = [
  coreAccessPlugin,
  coreAuthPlugin,
  coreUiPlugin,
  coreWorkspacePlugin,
  coreRecordsPlugin,
  coreReportsPlugin,
  coreDocumentsPlugin,
  coreAutomationPlugin,
  coreAdminPlugin,
  coreTenantPlugin,
  coreDataPlugin,
  coreMarketplacePlugin,
  coreSettingsPlugin,
  coreI18nPlugin,
  coreThemePlugin,
  coreLicensePlugin,
  coreAssistantPlugin,
  coreConversationsPlugin,
  ...BUNDLED_LOCALE_PLUGINS,
  ...BUNDLED_THEME_PLUGINS,
];
