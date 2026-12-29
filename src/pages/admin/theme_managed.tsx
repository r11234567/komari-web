import React, { useEffect, useMemo, useState } from "react";
import { Flex, Heading, Callout, Button } from "@radix-ui/themes";
import { usePublicInfo } from "@/contexts/PublicInfoContext";
import ConfigFormTabs from "@/components/admin/ConfigFormTabs";
import { toast } from "sonner";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { useTranslation } from "react-i18next";
import { resolveI18nText, type I18nText } from "@/utils/i18nText";
import {
  adminThemeManifestPath,
  getThemeConfigurationType,
  normalizeThemeManifest,
  THEME_CONFIGURATION_MANAGED,
} from "@/utils/themeConfiguration";

interface ThemeFieldBase {
  name?: I18nText; // 显示名（字符串或多语言字典）
  help?: I18nText; // 帮助文本（字符串或多语言字典）
  type: "title" | "switch" | "select" | "number" | "string" | "richtext";
  key?: string; // 对应设置键（title 无需）
  default?: any; // 默认值
  options?: string; // 仅 select 支持，逗号分隔
  required?: boolean;
}

const ThemeManaged: React.FC = () => {
  const { publicInfo, refresh } = usePublicInfo();
  const theme = publicInfo?.theme;
  const themeSettings = publicInfo?.theme_settings || {}; // 当前值
  const { t, i18n } = useTranslation();

  const currentLanguage =
    i18n.resolvedLanguage ||
    i18n.language ||
    (typeof navigator !== "undefined" ? navigator.language : "");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fields, setFields] = useState<ThemeFieldBase[]>([]);
  const [values, setValues] = useState<Record<string, any>>({});
  const [error, setError] = useState<string | null>(null);
  const [firstLoading, setFirstLoading] = useState(true);

  // 拉取主题配置
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    async function load() {
      if (!theme) {
        setFields([]);
        setValues({});
        setError(null);
        setLoading(false);
        setFirstLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch(adminThemeManifestPath(theme), {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const raw = await resp.json().catch(() => null);
        if (cancelled || controller.signal.aborted) return;
        const data = normalizeThemeManifest(raw);
        if (!data) throw new Error("Invalid theme manifest");
        const configuration = data.configuration;
        if (
          getThemeConfigurationType(configuration) !==
            THEME_CONFIGURATION_MANAGED ||
          !Array.isArray(configuration?.data)
        ) {
          setFields([]);
          setValues({});
          return;
        }
        const ds = configuration.data;
        setFields(ds);
        // 初始值：优先 publicInfo.theme_settings，其次 default
        const init: Record<string, any> = {};
        ds.forEach((f) => {
          if (f.type !== "title" && f.key) {
            init[f.key] =
              themeSettings && themeSettings[f.key] !== undefined
                ? themeSettings[f.key]
                : f.default;
          }
        });
        setValues(init);
      } catch (e: any) {
        if (
          cancelled ||
          controller.signal.aborted ||
          (typeof DOMException !== "undefined" &&
            e instanceof DOMException &&
            e.name === "AbortError") ||
          e?.name === "AbortError"
        ) {
          return;
        }
        setError(e.message || t("theme.load_config_failed"));
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setLoading(false);
          setFirstLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [theme, themeSettings, t]);

  const handleValueChange = (key: string, val: any) => {
    setValues((v) => ({ ...v, [key]: val }));
  };

  const payload = useMemo(() => {
    // 全量：对所有字段（非 title）输出当前值
    const obj: Record<string, any> = {};
    fields.forEach((f) => {
      if (f.type === "title" || !f.key) return;
      const current = values[f.key];
      // 直接使用当前值，undefined 时才用默认值
      if (current !== undefined) {
        obj[f.key] = current;
      } else if (f.default !== undefined) {
        obj[f.key] = f.default;
      } else {
        obj[f.key] = "";
      }
    });
    return obj;
  }, [fields, values]);

  const saveAll = async () => {
    if (!theme) return;
    console.log("保存前的 values:", values);
    console.log("保存前的 payload:", payload);
    setSaving(true);
    try {
      const resp = await fetch(
        `/api/admin/theme/settings?theme=${encodeURIComponent(theme)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!resp.ok) {
        const d = (await resp.json().catch(() => null)) as { message?: unknown } | null;
        const message =
          d && typeof d === "object" && typeof d.message === "string" && d.message
            ? d.message
            : `HTTP ${resp.status}`;
        throw new Error(message);
      }
      toast.success(t("settings.settings_saved"));
      // 刷新 publicInfo 以反映最新设置
      refresh();
    } catch (e: any) {
      toast.error(`${t("settings.settings_save_failed")}: ${e.message || e}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Flex
      direction="column"
      gap="4"
      className="km-page-admin-theme-managed h-full min-h-0 p-2 md:p-4"
    >
      {error && (
        <Callout.Root color="red">
          <Callout.Text>{error}</Callout.Text>
        </Callout.Root>
      )}
      {loading && firstLoading && <AdminPageLoading variant="form" className="p-0 md:p-0" />}
      {!loading && !error && fields.length === 0 && theme !== "default" && (
        <Callout.Root>
          <Callout.Text>{t("theme.no_config")}</Callout.Text>
        </Callout.Root>
      )}
      {fields.length > 0 ? (
        <ConfigFormTabs
          items={fields}
          values={values}
          onValueChange={handleValueChange}
          resolveText={(v) => resolveI18nText(v, currentLanguage)}
          className="km-admin-theme-managed-config min-h-0 flex-1"
          formClassName="km-theme-managed-form"
          header={
            <Flex justify="between" align="center" wrap="wrap" gap="3">
              <Heading size="4">
                {theme
                  ? t("theme.manage_with_name", {
                      name: theme === "default" ? "" : theme,
                    })
                  : t("theme.title")}
              </Heading>
              <Button onClick={saveAll} disabled={saving}>
                {t("common.save")}
              </Button>
            </Flex>
          }
          footer={
            <Flex className="mt-4">
              <Button onClick={saveAll} disabled={saving}>
                {t("common.save")}
              </Button>
            </Flex>
          }
        />
      ) : (
        <Heading size="4">
          {theme
            ? t("theme.manage_with_name", {
                name: theme === "default" ? "" : theme,
              })
            : t("theme.title")}
        </Heading>
      )}
    </Flex>
  );
};

export default ThemeManaged;
