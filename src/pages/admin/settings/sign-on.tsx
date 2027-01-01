import {
  SettingCardLabel,
  SettingCardSelect,
  SettingCardSwitch,
} from "@/components/admin/SettingCard";
import { updateSettingsWithToast, useSettings } from "@/lib/api";
import { Button, Callout, Flex, Text } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import AgentCredentialLifecycle from "@/components/admin/AgentCredentialLifecycle";
import ApiTokenManager from "@/components/admin/ApiTokenManager";
import React from "react";
import { Link } from "react-router-dom";
import { useAccount } from "@/contexts/AccountContext";
import AccountTwoFactorGate from "@/components/admin/AccountTwoFactorGate";
import { reloadGlobalSettings } from "@/lib/api";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";
import { getGateRemainingMs, isGateVerified, markGateVerified } from "@/utils/sudoState";

const OIDC_DEFS_CACHE_KEY = "admin:oidc:defs";
const oidcValuesCacheKey = (provider: string) => `admin:oidc:values:${provider}`;

export default function SignOnSettings() {
 return <SignOnGate />;
}
function SignOnGate() {
 const { account, loading, error } = useAccount();
 const { t } = useTranslation();
 const [verified, setVerified] = React.useState(() => isGateVerified("/api/admin/2fa/sign-on"));
 React.useEffect(() => {
  if (!verified) return;
  const remainingMs = getGateRemainingMs("/api/admin/2fa/sign-on");
  if (remainingMs <= 0) {
   setVerified(false);
   return;
  }
  const timer = window.setTimeout(() => setVerified(false), remainingMs);
  return () => window.clearTimeout(timer);
 }, [verified]);
 if (loading) return <AdminPageLoading variant="form" />;
 if (error) return <Text color="red">{error.message}</Text>;
 if (!(account?.trusted_2fa_enabled ?? account?.["2fa_enabled"])) return <div className="p-4 space-y-3">
  <Text as="p">{t("account.login_requires_2fa", "Enable two-factor authentication on your account before opening login settings.")}</Text>
  <Button asChild><Link to="/admin/account">{t("account.title")}</Link></Button>
 </div>;
 if (!verified) return <AccountTwoFactorGate endpoint="/api/admin/2fa/sign-on" onVerified={() => {
  markGateVerified("/api/admin/2fa/sign-on", 10 * 60 * 1000);
  setVerified(true);
  void reloadGlobalSettings(true).catch(() => {});
 }} />;
 return <SignOnSettingsBody />;
}

import { renderProviderInputs } from "@/utils/renderProviders";
import {
  initialOidcProviderState,
  oidcProviderSettingsReducer,
} from "@/utils/oidcProviderState";

function SignOnSettingsBody() {
  // Machine authorization management must remain reachable even if an
  // unrelated OAuth provider catalogue is empty or temporarily unavailable.
  return <><AgentCredentialLifecycle /><ApiTokenManager /><SignOnProviderSettings /></>;
}

function SignOnProviderSettings() {
  const { t } = useTranslation();
  const { settings, loading, error, refetch } = useSettings();
  const [state, dispatch] = React.useReducer(
    oidcProviderSettingsReducer,
    undefined,
    () => {
      const cachedDefs = getAdminCache<Record<string, unknown>>(OIDC_DEFS_CACHE_KEY);
      if (!cachedDefs) return initialOidcProviderState;
      const providerList = Object.keys(cachedDefs);
      const currentProvider =
        settings.o_auth_provider && providerList.includes(settings.o_auth_provider)
          ? settings.o_auth_provider
          : "";
      const cachedValues = currentProvider
        ? getAdminCache<Record<string, unknown>>(oidcValuesCacheKey(currentProvider))
        : undefined;
      return {
        ...initialOidcProviderState,
        providerDefs: cachedDefs,
        providerList,
        currentProvider,
        providerValues: cachedValues ?? {},
      };
    },
  );
  const {
    providerDefs,
    providerList,
    currentProvider,
    providerValues,
    catalogLoading,
    fieldsLoading,
    saving,
    catalogError: providerCatalogError,
    fieldsError: providerFieldsError,
    saveError: providerSaveError,
  } = state;
  const saveInFlightRef = React.useRef(false);
  const saveRequestIdRef = React.useRef(0);
  const currentProviderRef = React.useRef(currentProvider);
  const providerGenerationRef = React.useRef(state.providerGeneration);
  currentProviderRef.current = currentProvider;
  providerGenerationRef.current = state.providerGeneration;
  const [catalogReloadKey, setCatalogReloadKey] = React.useState(0);
  const [fieldsReloadKey, setFieldsReloadKey] = React.useState(0);

  // 拉取所有 provider 及字段定义
  React.useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    const hasCachedDefs = Boolean(getAdminCache<Record<string, unknown>>(OIDC_DEFS_CACHE_KEY));
    if (!hasCachedDefs || catalogReloadKey > 0) {
      dispatch({ type: "catalogFetchStart" });
    }
    fetch("/api/admin/settings/oidc", { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (res.ok && data?.status === "success" && data?.data) {
          setAdminCache(OIDC_DEFS_CACHE_KEY, data.data);
          dispatch({
            type: "catalogFetchSuccess",
            defs: data.data,
            defaultProvider: settings.o_auth_provider,
          });
        } else {
          dispatch({
            type: "catalogFetchError",
            message: data?.message || t("settings.sso.provider_fetch_failed"),
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          dispatch({
            type: "catalogFetchError",
            message: t("settings.sso.provider_fetch_failed"),
          });
        }
      });
    return () => controller.abort();
  }, [loading, settings.o_auth_provider, catalogReloadKey, t]);

  // 拉取当前 provider 的设置
  React.useEffect(() => {
    if (!currentProvider) {
      return;
    }
    const controller = new AbortController();
    const cachedValues = getAdminCache<Record<string, unknown>>(oidcValuesCacheKey(currentProvider));
    if (cachedValues !== undefined && fieldsReloadKey === 0) {
      dispatch({ type: "fieldsFetchSuccess", values: cachedValues });
    } else {
      dispatch({ type: "fieldsFetchStart" });
    }
    fetch(`/api/admin/settings/oidc?provider=${encodeURIComponent(currentProvider)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (res.ok && data?.status === "success" && data?.data) {
          let parsed: Record<string, unknown> = {};
          try {
            const candidate = JSON.parse(data.data.addition || "{}");
            if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
              parsed = candidate as Record<string, unknown>;
            }
          } catch {
            parsed = {};
          }
          setAdminCache(oidcValuesCacheKey(currentProvider), parsed);
          dispatch({ type: "fieldsFetchSuccess", values: parsed });
        } else {
          dispatch({
            type: "fieldsFetchError",
            message: data?.message || t("settings.sso.provider_settings_fetch_failed"),
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          dispatch({
            type: "fieldsFetchError",
            message: t("settings.sso.provider_settings_fetch_failed"),
          });
        }
      });
    return () => controller.abort();
  }, [currentProvider, fieldsReloadKey, t]);

  // 处理保存
  const handleOidcSave = async (values: Record<string, unknown>) => {
    if (saveInFlightRef.current || saving || !currentProvider || fieldsLoading || providerFieldsError) return;
    const targetProvider = currentProvider;
    const targetGeneration = state.providerGeneration;
    const saveId = ++saveRequestIdRef.current;
    const isCurrentContext = () =>
      currentProviderRef.current === targetProvider &&
      providerGenerationRef.current === targetGeneration;
    saveInFlightRef.current = true;
    dispatch({ type: "saveStart", provider: targetProvider, generation: targetGeneration });
    const body = {
      name: targetProvider,
      addition: JSON.stringify(values),
    };
    try {
      const res = await fetch("/api/admin/settings/oidc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.status !== "success") {
        const message = data?.message || t("settings.sso.provider_save_failed");
        dispatch({ type: "saveError", provider: targetProvider, generation: targetGeneration, message });
        if (isCurrentContext()) toast.error(message);
      } else {
        setAdminCache(oidcValuesCacheKey(targetProvider), values);
        dispatch({ type: "saveSuccess", provider: targetProvider, generation: targetGeneration, values });
        if (isCurrentContext()) toast.success(t("settings.settings_saved"));
      }
    } catch {
      const message = t("settings.sso.provider_save_failed");
      dispatch({ type: "saveError", provider: targetProvider, generation: targetGeneration, message });
      if (isCurrentContext()) toast.error(message);
    } finally {
      if (saveRequestIdRef.current === saveId) {
        saveInFlightRef.current = false;
      }
    }
  };

  // 渲染 provider 的输入项已抽象到 utils/renderProviders.tsx 中

  if (loading) {
    return <AdminPageLoading variant="form" />;
  }
  if (error) {
    return (
      <Callout.Root color="red" role="alert" size="1">
        <Callout.Text>
          <Flex align="center" gap="2" wrap="wrap">
            <span>{error}</span>
            <Button size="1" variant="soft" onClick={() => void refetch().catch(() => {})}>
              {t("common.refresh", "Refresh")}
            </Button>
          </Flex>
        </Callout.Text>
      </Callout.Root>
    );
  }

  return (
    <>
      <SettingCardLabel>{t("settings.sign_on.title")}</SettingCardLabel>
      <SettingCardSwitch
        title={t("settings.sign_on.disable_password")}
        defaultChecked={settings.disable_password_login}
        onChange={async (checked) => {
          await updateSettingsWithToast({ disable_password_login: checked }, t);
        }}
        className="km-page-admin-settings-sign-on km-setting-card"
      />
      <SettingCardLabel>{t("settings.sso.title")}</SettingCardLabel>
      <SettingCardSwitch
        title={t("settings.sso.enable")}
        defaultChecked={settings.o_auth_enabled}
        description={t("settings.sso.enable_description")}
        onChange={async (checked) => {
          await updateSettingsWithToast({ o_auth_enabled: checked }, t);
        }}
        className="km-setting-card"
      />
      {providerCatalogError && (
        <Callout.Root color="red" role="alert" size="1">
          <Callout.Text>
            <Flex align="center" gap="2" wrap="wrap">
              <span>{providerCatalogError}</span>
              <Button size="1" variant="soft" onClick={() => setCatalogReloadKey((k) => k + 1)}>
                {t("common.refresh", "Refresh")}
              </Button>
            </Flex>
          </Callout.Text>
        </Callout.Root>
      )}
      <SettingCardSelect
        title={String(t("settings.sso.provider"))}
        description={String(t("settings.sso.provider_description"))}
        options={providerList.map((p) => ({ value: p, label: p }))}
        value={currentProvider}
        OnSave={async (val: string) => {
          if (val === currentProvider) return;
          // Let rejections propagate so SettingCardSelect rolls back its UI selection.
          await updateSettingsWithToast({ o_auth_provider: val }, t);
          saveRequestIdRef.current += 1;
          saveInFlightRef.current = false;
          dispatch({ type: "switchProvider", provider: val });
        }}
      />
      {providerFieldsError && (
        <Callout.Root color="red" role="alert" size="1">
          <Callout.Text>
            <Flex align="center" gap="2" wrap="wrap">
              <span>{providerFieldsError}</span>
              <Button size="1" variant="soft" onClick={() => setFieldsReloadKey((k) => k + 1)}>
                {t("common.refresh", "Refresh")}
              </Button>
            </Flex>
          </Callout.Text>
        </Callout.Root>
      )}
      {providerSaveError && (
        <Callout.Root color="red" role="alert" size="1">
          <Callout.Text>{providerSaveError}</Callout.Text>
        </Callout.Root>
      )}
      {catalogLoading || fieldsLoading ? <AdminPageLoading variant="form" /> : (!providerFieldsError && renderProviderInputs({
        currentProvider,
        providerDefs,
        providerValues,
        translationPrefix: "settings.sso." + currentProvider,
        title: t("settings.sso.provider_fields"),
        description: t("settings.sso.provider_fields_description"),
        footer: t("settings.sso.callback_url_tips", { url: `${window.location.origin}/api/oauth_callback` }),
        setProviderValues: (updater) => dispatch({ type: "setValues", updater }),
        handleSave: handleOidcSave,
        t,
      }))}
    </>
  );
}
