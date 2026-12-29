import React from "react";

import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useAccount } from "@/contexts/AccountContext";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Flex,
  Heading,
  Skeleton,
  Text,
  TextField,
} from "@radix-ui/themes";
import { Github, Globe, User } from "lucide-react";
import AccountTwoFactorGate from "@/components/admin/AccountTwoFactorGate";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { isGateVerified, markGateVerified } from "@/utils/sudoState";
import TrustedCredentialVerification from "@/components/TrustedCredentialVerification";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { CredentialPurpose } from "@komari/proto/komari/credential/v1/credential_pb";
import { credentialHeader } from "@/api/connect/trustedCredential";
import { restCredentialResource } from "@/utils/credentialAction";
import { buildEnableTwoFactorRequest } from "@/utils/accountTwoFactor";
import { safeOAuthRedirectUrl } from "@/utils/loginRedirect";
import NativePasskeys from "@/components/admin/NativePasskeys";
import NativeCredentialContacts from "@/components/admin/NativeCredentialContacts";

const Account = () => {
  return <InnerLayout />;
};

const InnerLayout = () => {
  const { t } = useTranslation();
  const { account, loading, error, refresh } = useAccount();
  const [usernameSaving, setUsernameSaving] = React.useState(false);
  const [passwordSaving, setPasswordSaving] = React.useState(false);
  const [passwordDraft, setPasswordDraft] = React.useState<{ password: string } | null>(null);
  const [sensitiveAction, setSensitiveAction] = React.useState<SensitiveAction | null>(null);
  const [twoFaVerified, setTwoFaVerified] = React.useState(() => isGateVerified("/api/admin/2fa/verify"));
  if (loading) {
    return <AdminPageLoading variant="form" />;
  }
  if (error) {
    return <div>{error.message}</div>;
  }
  if ((account?.trusted_2fa_enabled ?? account?.["2fa_enabled"]) && !twoFaVerified) {
    return (
      <AccountTwoFactorGate
        onVerified={() => {
          markGateVerified("/api/admin/2fa/verify");
          setTwoFaVerified(true);
        }}
      />
    );
  }

  function handleSubmitUsernameChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextUsername = ((event.currentTarget as HTMLFormElement).username.value as string).trim();
    if (!account?.uuid || !nextUsername) return;
    setSensitiveAction({
      action: "account:update_username",
      targets: [account.uuid],
      resource: restCredentialResource("POST", "/api/admin/update/user"),
      title: t("account.change_username_title"),
      execute: async (token, signal) => {
        setUsernameSaving(true);
        try {
          const response = await fetch("/api/admin/update/user", {
            method: "POST",
            credentials: "same-origin",
            signal,
            headers: {
              "Content-Type": "application/json",
              ...(token ? { [credentialHeader]: token } : {}),
            },
            body: JSON.stringify({
              uuid: account.uuid,
              username: nextUsername,
            }),
          });
          if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.message || "Failed to update username");
          }
          toast.success(t("common.updated_successfully"));
          refresh();
        } finally {
          setUsernameSaving(false);
        }
      },
    });
  }
  function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const password = form.password.value;
    const password_repeat = form.password_repeat.value;
    if (!password || !password_repeat) {
      toast.error(t("account.password_empty_error"));
      return;
    }
    if (password !== password_repeat) {
      toast.error(t("account.password_mismatch_error"));
      return;
    }
    if (password.length < 8) {
      toast.error(t("account.password_too_short_error"));
      return;
    }
    if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(password)) {
      toast.error(t("account.password_strength_error"));
      return;
    }
    setPasswordDraft({ password });
    form.reset();
  }
  async function savePassword(token: string, signal: AbortSignal) {
    if (!passwordDraft || !account) return;
    setPasswordSaving(true);
    try {
      const response = await fetch("/api/admin/update/user", {
        method: "POST", credentials: "same-origin", signal,
        headers: { "Content-Type": "application/json", ...(token ? { [credentialHeader]: token } : {}) },
        body: JSON.stringify({ uuid: account.uuid, password: passwordDraft.password }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || "Failed to update password");
      }
      setPasswordDraft(null);
      toast.success(t("common.updated_successfully"));
      setTimeout(() => { window.location.href = "/"; }, 2000);
    } finally { setPasswordSaving(false); }
  }
  
  // SSO 辅助函数
  function getSSOInfo() {
    if (!account?.sso_id) return null;
    
    const [platform, uniqueId] = account.sso_id.split('_', 2);
    return {
      platform: platform || '',
      uniqueId: uniqueId || '',
      isBound: !!account.sso_id
    };
  }
  
  function getSSOIcon(platform: string) {
    switch (platform.toLowerCase()) {
      case 'github':
        return <Github className="size-5" />;
      case 'google':
        return <Globe className="size-5" />;
      default:
        return <User className="size-5" />;
    }
  }
  
  function getSSODisplayName(platform: string) {
    switch (platform.toLowerCase()) {
      case 'github':
        return 'GitHub';
      case 'google':
        return 'Google';
      case 'gitlab':
        return 'GitLab';
      case 'discord':
        return 'Discord';
      default:
        return platform.charAt(0).toUpperCase() + platform.slice(1);
    }
  }
  
  const handleSSOAuth = () => {
    const ssoInfo = getSSOInfo();
    if (ssoInfo?.isBound) {
      setSensitiveAction({
        action: "account:unbind_sso",
        targets: [account?.uuid ?? ""],
        resource: restCredentialResource("POST", "/api/admin/oauth2/unbind"),
        title: t("account_settings.confirm_unbind"),
        execute: async (token, signal) => {
          const response = await fetch("/api/admin/oauth2/unbind", {
            method: "POST",
            credentials: "same-origin",
            signal,
            headers: token ? { [credentialHeader]: token } : undefined,
          });
          if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(
              t("account_settings.unbind_sso_failed", {
                provider: getSSODisplayName(ssoInfo.platform),
                error: error.message || t("common.unknownError"),
              }),
            );
          }
          toast.success(t("account_settings.unbind_sso_success", { provider: getSSODisplayName(ssoInfo.platform) }));
          refresh();
        },
      });
      return;
    }
    setSensitiveAction({
      action: "account:bind_sso",
      targets: [account?.uuid ?? ""],
      resource: restCredentialResource("POST", "/api/admin/oauth2/bind"),
      title: t("account_settings.bind_sso"),
      execute: async (token, signal) => {
        const response = await fetch("/api/admin/oauth2/bind", {
          method: "POST",
          credentials: "same-origin",
          signal,
          headers: token ? { [credentialHeader]: token } : undefined,
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.message || t("account_settings.sso_auth_failed"));
        }
        const payload = await response.json().catch(() => ({}));
        const redirectUrl = safeOAuthRedirectUrl(payload?.data?.redirect_url);
        window.location.assign(redirectUrl);
      },
    });
  };
  const ssoInfo = getSSOInfo();
  const platform = ssoInfo?.platform ?? "";
  const displayName = getSSODisplayName(platform);
  const totpEnabled = Boolean(account?.["2fa_enabled"]);
  return (
    <main className="km-page-admin-account w-full max-w-6xl space-y-5 p-4">
      <header>
        <Heading size="6">{t("account.title")}</Heading>
        <Text size="2" color="gray">{account?.username}</Text>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card className="km-setting-card min-w-0" size="3">
          <form className="km-account-profile-form flex flex-col gap-3" onSubmit={handleSubmitUsernameChange}>
            <Heading size="4" as="h2"><label htmlFor="username">{t("account.change_username_title")}</label></Heading>
            <TextField.Root id="username" name="username" autoComplete="username" defaultValue={account?.username} required />
            <Button className="self-start" disabled={usernameSaving} type="submit">{t("account.change_username_button")}</Button>
          </form>
        </Card>
        <Card className="km-setting-card min-w-0" size="3">
          <form onSubmit={changePassword} className="km-account-password-form flex flex-col gap-3">
            <Heading size="4" as="h2">{t("account.change_password_title")}</Heading>
            <label className="flex flex-col gap-1">
              <Text size="2">{t("account.new_password")}</Text>
              <TextField.Root name="password" type="password" autoComplete="new-password" required />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2">{t("account.new_password_repeat")}</Text>
              <TextField.Root name="password_repeat" type="password" autoComplete="new-password" required />
            </label>
            <Button className="self-start" disabled={passwordSaving} type="submit">{t("account.change_password_button")}</Button>
          </form>
        </Card>
        <Card className="km-setting-card km-account-2fa min-w-0" size="3">
          <Flex direction="column" gap="3">
            <Flex align="center" gap="2">
              <Heading size="4" as="h2">TOTP</Heading>
              <Badge color={totpEnabled ? "green" : "gray"}>{t(totpEnabled ? "account.totp.enabled" : "account.totp.disabled")}</Badge>
            </Flex>
            <Text size="2" color="gray">{t("account.totp.description")}</Text>
            {totpEnabled ? <TotpEnabled /> : (
              <TotpDisabled
                accountUuid={account?.uuid}
                requiresStepUp={Boolean(account?.trusted_2fa_enabled)}
                onRequestSensitiveAction={setSensitiveAction}
                onEnabled={() => setTwoFaVerified(true)}
              />
            )}
          </Flex>
        </Card>
        <Card className="km-setting-card min-w-0" size="3"><NativePasskeys key={account?.uuid} /></Card>
        <Card className="km-setting-card min-w-0" size="3"><NativeCredentialContacts /></Card>
        <Card className="km-setting-card km-account-sso min-w-0" size="3">
          <Flex direction="column" gap="3">
            <Flex align="center" gap="2" wrap="wrap">
              <Heading size="4" as="h2">{t("settings.sso.title")}</Heading>
              <Badge color={ssoInfo?.isBound ? "green" : "gray"}>
                {t(ssoInfo?.isBound ? "account_settings.sso_bound" : "account_settings.sso_not_bound")}
              </Badge>
            </Flex>
            {ssoInfo?.isBound ? (
              <>
                <Flex gap="2" align="center" wrap="wrap">
                  {getSSOIcon(platform)}
                  <Text size="2" className="break-all">{displayName} ID: {ssoInfo.uniqueId}</Text>
                </Flex>
                <Dialog.Root>
                  <Dialog.Trigger>
                    <Button variant="soft" color="red" className="self-start">{t("account_settings.unbind_sso", { provider: displayName })}</Button>
                  </Dialog.Trigger>
                  <Dialog.Content>
                    <Dialog.Title>{t("account_settings.confirm_unbind")}</Dialog.Title>
                    <Dialog.Description>{t("account_settings.unbind_sso_warning", { provider: displayName })}</Dialog.Description>
                    <Flex gap="2" justify="end" mt="4">
                      <Dialog.Close><Button variant="soft">{t("common.cancel")}</Button></Dialog.Close>
                      <Dialog.Close><Button color="red" onClick={handleSSOAuth}>{t("account_settings.confirm_unbind")}</Button></Dialog.Close>
                    </Flex>
                  </Dialog.Content>
                </Dialog.Root>
              </>
            ) : (
              <Button variant="soft" className="self-start" onClick={handleSSOAuth}>
                <User className="size-4" />{t("account_settings.bind_sso")}
              </Button>
            )}
          </Flex>
        </Card>
      </div>
      <Dialog.Root open={Boolean(passwordDraft)} onOpenChange={(open) => { if (!open && !passwordSaving) setPasswordDraft(null); }}>
        <Dialog.Content>
          <Dialog.Title>{t("account.change_password_button")}</Dialog.Title>
          <Dialog.Description>{t("login.two_factor")}</Dialog.Description>
          <TrustedCredentialVerification purpose={CredentialPurpose.SENSITIVE_OPERATION} resource={`account:password:${account?.uuid ?? ""}`} onAuthorized={savePassword} />
          <Button type="button" variant="soft" disabled={passwordSaving} onClick={() => setPasswordDraft(null)}>{t("common.cancel")}</Button>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={sensitiveAction} onClose={() => setSensitiveAction(null)} />
    </main>
  );
};
const TotpDisabled = ({
  accountUuid,
  requiresStepUp = false,
  onRequestSensitiveAction,
  onEnabled,
}: {
  accountUuid?: string;
  requiresStepUp?: boolean;
  onRequestSensitiveAction?: (request: SensitiveAction) => void;
  onEnabled?: () => void;
}) => {
  const { t } = useTranslation();
  const { refresh } = useAccount();
  const [saving, setSaving] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [qrcode, setQRCode] = React.useState<string | null>(null);
  const [code, setCode] = React.useState<string>("");

  React.useEffect(() => {
    if (!isOpen) {
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    setIsLoading(true);
    setQRCode(null);
    setCode("");
    fetch("/api/admin/2fa/generate", {
      method: "POST",
      credentials: "same-origin",
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(t("account.qr_fetch_error"));
        }
        return response.blob();
      })
      .then((blob) => {
        createdUrl = URL.createObjectURL(blob);
        if (active) {
          setQRCode(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      })
      .catch((err) => {
        if (active) {
          toast.error(err.message);
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isOpen, t]);

  const submitEnable = async (
    submittedCode: string,
    credentialToken?: string,
    signal?: AbortSignal,
  ) => {
    const { url, init } = buildEnableTwoFactorRequest(submittedCode, credentialToken, signal);
    const res = await fetch(url, init);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || t("account.totp.enable_failed"));
    }
    await res.json().catch(() => ({}));
    toast.success(t("common.updated_successfully"));
    setIsOpen(false);
    setCode("");
    onEnabled?.();
    await refresh();
  };

  const handleEnableTotp = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      toast.error(t("account.otp_empty_error"));
      return;
    }
    if (requiresStepUp && onRequestSensitiveAction) {
      setIsOpen(false);
      onRequestSensitiveAction({
        action: "account:enable_2fa",
        targets: [accountUuid ?? ""],
        resource: restCredentialResource("POST", "/api/admin/2fa/enable"),
        title: t("account.totp.enable"),
        execute: (token, signal) => submitEnable(trimmedCode, token, signal),
      });
      return;
    }
    setSaving(true);
    void submitEnable(trimmedCode)
      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
      .finally(() => setSaving(false));
  };

  return (
    <Flex direction="column" gap="2" className="km-account-2fa-enable">
      <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
        <Dialog.Trigger>
          <Button className="self-start" variant="soft">{t("account.totp.enable")}</Button>
        </Dialog.Trigger>
        <Dialog.Content>
          <Dialog.Title>{t("account.totp.enable")}</Dialog.Title>
          <Dialog.Description size="2">{t("account.totp.qr_hint")}</Dialog.Description>
          <Flex direction="column" gap="3" mt="3">
            <div className="flex justify-center">
              {isLoading ? (
                <Skeleton width="200px" height="200px" />
              ) : qrcode ? (
                <img src={qrcode} alt={t("account.totp.qr_alt")} width={200} height={200} />
              ) : null}
            </div>
            <form className="km-account-2fa-form flex flex-col gap-3" onSubmit={handleEnableTotp}>
              <label className="flex flex-col gap-1">
                <Text size="2">{t("account.totp.code_hint")}</Text>
                <TextField.Root
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  name="code"
                  placeholder="000000"
                  value={code}
                  disabled={!qrcode || saving}
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              <Flex gap="2" justify="end">
                <Dialog.Close><Button type="button" variant="soft" disabled={saving}>{t("common.cancel")}</Button></Dialog.Close>
                <Button disabled={saving || !qrcode} type="submit">{t("account.totp.enable")}</Button>
              </Flex>
            </form>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
    </Flex>
  );
};

const TotpEnabled = () => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const { refresh } = useAccount();
  const disableTotp = async (token: string, signal: AbortSignal) => {
    setSaving(true);
    try {
      const response = await fetch("/api/admin/2fa/disable", {
        method: "POST", credentials: "same-origin", signal, headers: token ? { [credentialHeader]: token } : undefined,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || t("account.totp.disable_failed"));
      }
      toast.success(t("common.updated_successfully")); setIsOpen(false); await refresh();
    } finally { setSaving(false); }
  };
  return (
    <Flex direction="column" gap="2" className="km-account-2fa-disable">
      <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
        <Dialog.Trigger>
          <Button className="self-start" variant="soft" color="red">{t("account.totp.disable")}</Button>
        </Dialog.Trigger>
        <Dialog.Content>
          <Dialog.Title>{t("account.totp.disable")}</Dialog.Title>
          <Dialog.Description>{t("account.totp.disable_confirmation")}</Dialog.Description>
          <TrustedCredentialVerification purpose={CredentialPurpose.SENSITIVE_OPERATION} resource="rest:POST:/api/admin/2fa/disable" onAuthorized={disableTotp} />
          <Button variant="soft" disabled={saving} onClick={() => setIsOpen(false)}>{t("common.cancel")}</Button>
        </Dialog.Content>
      </Dialog.Root>
    </Flex>
  );
};

export default Account;
