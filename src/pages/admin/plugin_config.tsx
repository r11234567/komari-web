import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Blocks } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import {
  Box,
  Button,
  Callout,
  Card,
  Flex,
  Heading,
  Text,
} from "@radix-ui/themes";

import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";
import PluginIcon from "@/components/admin/PluginIcon";
import ConfigFormTabs from "@/components/admin/ConfigFormTabs";
import {
  getAdminPluginConfiguration,
  listAdminPlugins,
  setAdminPluginConfiguration,
} from "@/api/connect/admin";
import { resolveI18nText } from "@/utils/i18nText";
import type { I18nText } from "@/utils/i18nText";
import type { PluginConfiguration, PluginInfo, PluginConfigItem } from "@/types/plugin";

// 插件配置：左侧插件列表，右侧具体插件的配置项（与主题配置一致）。
export default function PluginConfigPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language || "";

  const [searchParams] = useSearchParams();
  const pluginsCacheKey = "admin:plugins";
  const initialPlugins = getAdminCache<PluginInfo[]>(pluginsCacheKey);
  const [plugins, setPlugins] = useState<PluginInfo[]>(() => initialPlugins ?? []);
  const [loading, setLoading] = useState(initialPlugins === undefined);
  const [selected, setSelected] = useState<PluginInfo | null>(null);
  const [autoSelectDone, setAutoSelectDone] = useState(false);
  const [configuration, setConfiguration] = useState<PluginConfiguration | null>(null);
  const [values, setValues] = useState<Record<string, any>>({});
  const [savingShorts, setSavingShorts] = useState<Record<string, boolean>>({});
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectControllerRef = useRef<AbortController | null>(null);
  const selectRequestIdRef = useRef(0);
  const selectedShortRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const displayText = useCallback(
    (value: I18nText | undefined) => resolveI18nText(value, language) || "",
    [language],
  );

  // 插件是否声明了可编辑配置项（忽略 title 分组项），无配置项的插件不显示在列表中。
  const hasConfiguration = (plugin: PluginInfo) =>
    Array.isArray(plugin?.configuration?.data) &&
    plugin!.configuration!.data!.some((item) => item.type !== "title");

  const configurablePlugins = useMemo(
    () => plugins.filter(hasConfiguration),
    [plugins],
  );

  const loadList = useCallback(async (signal = AbortSignal.timeout(15_000)) => {
    try {
      const next = await listAdminPlugins(signal);
      setAdminCache(pluginsCacheKey, next);
      setPlugins(next);
    } catch (e) {
      if (signal.aborted) return;
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    loadList(controller.signal).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      mountedRef.current = false;
      controller.abort(new DOMException("Page unmounted", "AbortError"));
      selectControllerRef.current?.abort(new DOMException("Page unmounted", "AbortError"));
    };
  }, [loadList]);


  const selectPlugin = useCallback(async (plugin: PluginInfo) => {
    selectControllerRef.current?.abort(new DOMException("Switched plugin", "AbortError"));
    const controller = new AbortController();
    selectControllerRef.current = controller;
    const requestId = ++selectRequestIdRef.current;

    selectedShortRef.current = plugin.short;
    setSelected(plugin);
    setConfiguration(null);
    setValues({});
    setError(null);
    setLoadingConfig(true);
    try {
      const result = await getAdminPluginConfiguration(
        plugin.short,
        AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      );
      if (controller.signal.aborted || selectRequestIdRef.current !== requestId) {
        return;
      }
      const configuration = result?.configuration || {};
      setConfiguration(configuration);
      const items: PluginConfigItem[] = Array.isArray(configuration.data)
        ? configuration.data
        : [];
      const init: Record<string, any> = {};
      items.forEach((item) => {
        if (item.type !== "title" && item.key) {
          const saved = result?.data?.[item.key];
          const value = saved !== undefined ? saved : item.default;
          init[item.key] = item.type === "nodes" || item.type === "pingtasks"
            ? typeof value === "string" ? value : JSON.stringify(value ?? [])
            : value;
        }
      });
      setValues(init);
    } catch (e) {
      if (controller.signal.aborted || selectRequestIdRef.current !== requestId) {
        return;
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (selectRequestIdRef.current === requestId) {
        setLoadingConfig(false);
      }
    }
  }, []);
  // 从插件管理页跳转过来时（?short=xxx）自动选中对应插件。
  useEffect(() => {
    if (loading || autoSelectDone) return;
    const target = searchParams.get("short");
    if (!target || configurablePlugins.length === 0) return;
    const plugin = configurablePlugins.find((item) => item.short === target);
    if (plugin) {
      setAutoSelectDone(true);
      selectPlugin(plugin);
    }
  }, [loading, autoSelectDone, searchParams, configurablePlugins, selectPlugin]);

  const handleValueChange = (key: string, value: any) => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  const saveAll = async () => {
    if (!selected || loadingConfig || savingShorts[selected.short]) return;
    const targetShort = selected.short;
    const targetName = displayText(selected.name) || targetShort;
    const snapshotValues = { ...values };
    setSavingShorts((current) => ({ ...current, [targetShort]: true }));
    try {
      await setAdminPluginConfiguration({
        short: targetShort,
        values: snapshotValues,
        signal: AbortSignal.timeout(15_000),
      });
      const switchedAway = !mountedRef.current || selectedShortRef.current !== targetShort;
      const savedMessage = t("plugin.config_saved", "Configuration saved");
      toast.success(switchedAway ? `${targetName}: ${savedMessage}` : savedMessage);
    } catch (e) {
      const switchedAway = !mountedRef.current || selectedShortRef.current !== targetShort;
      const failedMessage = `${t("plugin.config_save_failed", "Failed to save configuration")}: ${
        e instanceof Error ? e.message : String(e)
      }`;
      toast.error(switchedAway ? `${targetName}: ${failedMessage}` : failedMessage);
    } finally {
      if (mountedRef.current) {
        setSavingShorts((current) => {
          if (!current[targetShort]) return current;
          const next = { ...current };
          delete next[targetShort];
          return next;
        });
      }
    }
  };

  if (loading) return <AdminPageLoading variant="form" />;

  const isSavingSelected = Boolean(selected && savingShorts[selected.short]);
  const items: PluginConfigItem[] = Array.isArray(configuration?.data)
    ? configuration.data
    : [];
  const hasItems = items.some((item) => item.type !== "title");

  return (
    <Box className="km-page-admin-plugin-config h-full min-h-0 p-4">
      <ConfigFormTabs
        items={items}
        values={values}
        onValueChange={handleValueChange}
        resolveText={displayText}
        className="h-full"
        header={
          <Flex direction="column" gap="3">
            <Flex justify="between" align="center" wrap="wrap" gap="3">
              <Flex align="center" gap="2">
                <Blocks size={20} />
                <Heading size="4">{t("plugin.config", "Configuration")}</Heading>
              </Flex>
              {selected && !error && hasItems && (
                <Button onClick={saveAll} disabled={isSavingSelected || loadingConfig}>
                  {isSavingSelected ? t("plugin.saving", "Saving...") : t("common.save")}
                </Button>
              )}
            </Flex>
            {selected && !error && hasItems && (
              <Text weight="bold">
                {displayText(selected.name) || selected.short}
              </Text>
            )}
          </Flex>
        }
        notice={
          !selected || loadingConfig || error || !hasItems ? (
            <Box className="mb-4">
              {!selected ? (
                <Callout.Root>
                  <Callout.Text>{t("plugin.config_select_hint", "Select a plugin to configure")}</Callout.Text>
                </Callout.Root>
              ) : loadingConfig ? (
                <AdminPageLoading variant="form" className="p-0 md:p-0" />
              ) : error ? (
                <Callout.Root color="red">
                  <Callout.Text>{error}</Callout.Text>
                </Callout.Root>
              ) : (
                <Callout.Root>
                  <Callout.Text>{t("plugin.config_no_items", "This plugin has no configuration items")}</Callout.Text>
                </Callout.Root>
              )}
            </Box>
          ) : undefined
        }
        sidebar={
          <Card>
            <Flex direction="column" gap="1">
              {configurablePlugins.length === 0 && (
                <Text size="2" color="gray">
                  {plugins.length === 0
                    ? t("plugin.no_plugins", "No plugins installed yet")
                    : t("plugin.config_no_configurable_plugins", "No plugins with configuration items")}
                </Text>
              )}
              {configurablePlugins.map((plugin) => {
                const isActive = selected?.short === plugin.short;
                return (
                  <button
                    key={plugin.short}
                    type="button"
                    onClick={() => selectPlugin(plugin)}
                    className="group flex w-full items-center gap-2 rounded-md p-2 text-left transition-colors duration-200 hover:bg-accent-3"
                    style={{
                      borderLeft: isActive
                        ? "4px solid var(--accent-8)"
                        : "4px solid transparent",
                      backgroundColor: isActive ? "var(--accent-4)" : "transparent",
                      color: isActive ? "var(--accent-10)" : "inherit",
                    }}
                  >
                    <PluginIcon plugin={plugin} size={16} className="h-5 w-5 shrink-0" style={{ opacity: isActive ? 1 : 0.7 }} />
                    <Text
                      size="2"
                      weight={isActive ? "bold" : "medium"}
                      className="min-w-0 truncate"
                    >
                      {displayText(plugin.name) || plugin.short}
                    </Text>
                  </button>
                );
              })}
            </Flex>
          </Card>
        }
      />
    </Box>
  );
}
