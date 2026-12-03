import { Theme } from "@radix-ui/themes";
import i18next from "i18next";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";
import { BrowserRouter } from "react-router-dom";
import BillingCenter from "@/pages/admin/billing";
import en from "@/i18n/locales/en.json";
import "@radix-ui/themes/styles.css";
import "@/global.css";

void i18next.use(initReactI18next).init({
  lng: "en",
  resources: { en: { translation: en } },
}).then(() => {
  createRoot(document.getElementById("root")!).render(
    <BrowserRouter><Theme><BillingCenter /></Theme></BrowserRouter>,
  );
});
