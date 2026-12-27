export interface OidcProviderState {
  providerDefs: Record<string, unknown>;
  providerList: string[];
  currentProvider: string;
  providerValues: Record<string, unknown>;
  catalogLoading: boolean;
  fieldsLoading: boolean;
  saving: boolean;
  catalogError: string;
  fieldsError: string;
  saveError: string;
}

export const initialOidcProviderState: OidcProviderState = {
  providerDefs: {},
  providerList: [],
  currentProvider: "",
  providerValues: {},
  catalogLoading: false,
  fieldsLoading: false,
  saving: false,
  catalogError: "",
  fieldsError: "",
  saveError: "",
};

export type OidcProviderAction =
  | { type: "catalogFetchStart" }
  | { type: "catalogFetchSuccess"; defs: Record<string, unknown>; defaultProvider?: string }
  | { type: "catalogFetchError"; message: string }
  | { type: "switchProvider"; provider: string }
  | { type: "fieldsFetchStart" }
  | { type: "fieldsFetchSuccess"; values: Record<string, unknown> }
  | { type: "fieldsFetchError"; message: string }
  | { type: "setValues"; updater: (prev: Record<string, unknown>) => Record<string, unknown> }
  | { type: "saveStart" }
  | { type: "saveSuccess"; values: Record<string, unknown> }
  | { type: "saveError"; message: string };

export function oidcProviderSettingsReducer(
  state: OidcProviderState,
  action: OidcProviderAction,
): OidcProviderState {
  switch (action.type) {
    case "catalogFetchStart":
      return {
        ...state,
        catalogLoading: true,
        catalogError: "",
      };
    case "catalogFetchSuccess": {
      const providerList = Object.keys(action.defs);
      const keepCurrent = state.currentProvider && providerList.includes(state.currentProvider);
      const nextProvider = keepCurrent
        ? state.currentProvider
        : action.defaultProvider && providerList.includes(action.defaultProvider)
          ? action.defaultProvider
          : "";
      const providerChanged = nextProvider !== state.currentProvider;
      return {
        ...state,
        catalogLoading: false,
        catalogError: "",
        providerDefs: action.defs,
        providerList,
        currentProvider: nextProvider,
        providerValues: providerChanged ? {} : state.providerValues,
        fieldsError: providerChanged ? "" : state.fieldsError,
        saveError: providerChanged ? "" : state.saveError,
      };
    }
    case "catalogFetchError":
      return {
        ...state,
        catalogLoading: false,
        catalogError: action.message,
      };
    case "switchProvider":
      if (action.provider === state.currentProvider) return state;
      return {
        ...state,
        currentProvider: action.provider,
        providerValues: {},
        fieldsLoading: Boolean(action.provider),
        fieldsError: "",
        saveError: "",
      };
    case "fieldsFetchStart":
      return {
        ...state,
        providerValues: {},
        fieldsLoading: true,
        fieldsError: "",
        saveError: "",
      };
    case "fieldsFetchSuccess":
      return {
        ...state,
        fieldsLoading: false,
        fieldsError: "",
        providerValues: action.values,
      };
    case "fieldsFetchError":
      return {
        ...state,
        fieldsLoading: false,
        fieldsError: action.message,
        providerValues: {},
      };
    case "setValues":
      return {
        ...state,
        providerValues: action.updater(state.providerValues),
      };
    case "saveStart":
      return {
        ...state,
        saving: true,
        saveError: "",
      };
    case "saveSuccess":
      return {
        ...state,
        saving: false,
        saveError: "",
        providerValues: action.values,
      };
    case "saveError":
      return {
        ...state,
        saving: false,
        saveError: action.message,
      };
  }
}
