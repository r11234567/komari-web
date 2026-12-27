import {
  SettingCardLabel,
  SettingCardSelect,
  SettingCardSwitch,
} from "@/components/admin/SettingCard";
import { updateSettingsWithToast, useSettings } from "@/lib/api";
import { Button, Callout, Flex, Text } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Loading from "@/components/loading";
import AgentCredentialLifecycle from "@/components/admin/AgentCredentialLifecycle";
import ApiTokenManager from "@/components/admin/ApiTokenManager";
import React from "react";
import { Link } from "react-router-dom";
import { AccountProvider, useAccount } from "@/contexts/AccountContext";
import AccountTwoFactorGate from "@/components/admin/AccountTwoFactorGate";
import { reloadGlobalSettings } from "@/lib/api";

export default function SignOnSettings() {
 return <AccountProvider><SignOnGate /></AccountProvider>;
}
function SignOnGate() {
 const { account, loading, error } = useAccount();
 const { t } = useTranslation();
 const [verified, setVerified] = React.useState(false);
 React.useEffect(() => {
  if (!verified) return;
  const timer = window.setTimeout(() => setVerified(false), 10 * 60 * 1000);
  return () => window.clearTimeout(timer);
 }, [verified]);
 if (loading) return <Loading />;
 if (error) return <Text color="red">{error.message}</Text>;
 if (!(account?.trusted_2fa_enabled ?? account?.["2fa_enabled"])) return <div className="p-4 space-y-3">
  <Text as="p">{t("account.login_requires_2fa", "Enable two-factor authentication on your account before opening login settings.")}</Text>
  <Button asChild><Link to="/admin/account">{t("account.title")}</Link></Button>
 </div>;
 if (!verified) return <AccountTwoFactorGate endpoint="/api/admin/2fa/sign-on" onVerified={async () => {
  await reloadGlobalSettings(true);
  setVerified(true);
 }} />;
 return <SignOnSettingsBody />;
}

import { renderProviderInputs } from "@/utils/renderProviders";

function SignOnSettingsBody() {
  // Machine authorization management must remain reachable even if an
  // unrelated OAuth provider catalogue is empty or temporarily unavailable.
  return <><AgentCredentialLifecycle /><ApiTokenManager /><SignOnProviderSettings /></>;
}

function SignOnProviderSettings() {
  const { t } = useTranslation();
  const { settings, loading, error } = useSettings();
  const [providerDefs, setProviderDefs] = React.useState<any>({});
  const [providerList, setProviderList] = React.useState<string[]>([]);
  const [currentProvider, setCurrentProvider] = React.useState<string>("");
  const [providerValues, setProviderValues] = React.useState<any>({});
  const [providerLoading, setProviderLoading] = React.useState(false);
  const [providerCatalogError, setProviderCatalogError] = React.useState("");
  const [providerFieldsError, setProviderFieldsError] = React.useState("");
  const [providerSaveError, setProviderSaveError] = React.useState("");
  const [catalogReloadKey, setCatalogReloadKey] = React.useState(0);
  const [fieldsReloadKey, setFieldsReloadKey] = React.useState(0);

  // 拉取所有 provider 及字段定义
  React.useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    setProviderLoading(true);
    setProviderCatalogError("");
    fetch("/api/admin/settings/oidc", { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (res.ok && data?.status === "success" && data?.data) {
          setProviderDefs(data.data);
          const providers = Object.keys(data.data);
          setProviderList(providers);
          setCurrentProvider((prev) => {
            if (prev && providers.includes(prev)) return prev;
            return settings.o_auth_provider && providers.includes(settings.o_auth_provider)
              ? settings.o_auth_provider
              : "";
          });
        } else {
          setProviderCatalogError(data?.message || t("settings.sso.provider_fetch_failed"));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProviderCatalogError(t("settings.sso.provider_fetch_failed"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProviderLoading(false);
      });
    return () => controller.abort();
  }, [loading, settings.o_auth_provider, catalogReloadKey, t]);

  // 拉取当前 provider 的设置
  React.useEffect(() => {
    if (!currentProvider) {
      setProviderFieldsError("");
      setProviderSaveError("");
      return;
    }
    const controller = new AbortController();
    setProviderLoading(true);
    setProviderFieldsError("");
    setProviderSaveError("");
    fetch(`/api/admin/settings/oidc?provider=${encodeURIComponent(currentProvider)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (res.ok && data?.status === "success" && data?.data) {
          try {
            setProviderValues(JSON.parse(data.data.addition || "{}"));
          } catch {
            setProviderValues({});
          }
        } else {
          setProviderFieldsError(data?.message || t("settings.sso.provider_settings_fetch_failed"));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProviderFieldsError(t("settings.sso.provider_settings_fetch_failed"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProviderLoading(false);
      });
    return () => controller.abort();
  }, [currentProvider, fieldsReloadKey, t]);

  // 处理保存
  const handleOidcSave = async (values: any) => {
    setProviderLoading(true);
    setProviderSaveError("");
    const body = {
      name: currentProvider,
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
        setProviderSaveError(message);
        toast.error(message);
      } else {
        setProviderValues(values);
        toast.success(t("settings.settings_saved"));
      }
    } catch {
      const message = t("settings.sso.provider_save_failed");
      setProviderSaveError(message);
      toast.error(message);
    } finally {
      setProviderLoading(false);
    }
  };

  // 渲染 provider 的输入项已抽象到 utils/renderProviders.tsx 中

  if (loading) {
    return <Loading />;
  }
  if (error) {
    return <Text color="red">{error}</Text>;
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
          await updateSettingsWithToast({ o_auth_provider: val }, t);
          setProviderSaveError("");
          setCurrentProvider(val);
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
      {providerLoading ? <Loading /> : renderProviderInputs({
        currentProvider,
        providerDefs,
        providerValues,
        translationPrefix: "settings.sso." + currentProvider,
        title: t("settings.sso.provider_fields"),
        description: t("settings.sso.provider_fields_description"),
        footer: t("settings.sso.callback_url_tips", { url: `${window.location.origin}/api/oauth_callback` }),
        setProviderValues,
        handleSave: handleOidcSave,
        t,
      })}
    </>
  );
}
