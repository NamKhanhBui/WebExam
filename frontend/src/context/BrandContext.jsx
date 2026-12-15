import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import {
  DEFAULT_BRAND_CONFIG,
  normalizeBrandConfig,
  readCachedBrand,
  writeCachedBrand,
  applyBrandToDocument
} from "../brandConfig";
import { isFirebaseConfigured } from "../firebase";
import {
  getSchoolProfileSettings,
  saveSchoolProfileSettings
} from "../services/firebaseApi";

const BrandContext = createContext(null);

const isEnvLockedBrand =
  typeof import.meta !== "undefined" &&
  String(import.meta.env?.VITE_BRAND_LOCK_ENV || "").toLowerCase() === "true";

export function BrandProvider({ children }) {
  const [brand, setBrand] = useState(() =>
    isEnvLockedBrand ? DEFAULT_BRAND_CONFIG : readCachedBrand()
  );
  const [loading, setLoading] = useState(!isEnvLockedBrand);

  // Apply CSS hue & favicon synchronously on mount and whenever brand updates
  useEffect(() => {
    applyBrandToDocument(brand);
  }, [brand]);

  const refreshBrand = useCallback(async () => {
    if (isEnvLockedBrand || !isFirebaseConfigured) {
      setLoading(false);
      return;
    }
    try {
      const remote = await getSchoolProfileSettings();
      if (remote) {
        const merged = normalizeBrandConfig(remote, DEFAULT_BRAND_CONFIG);
        setBrand(merged);
        writeCachedBrand(merged);
      }
    } catch {
      // Fall back silently to cached/env defaults if offline or rules not yet deployed
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshBrand();
  }, [refreshBrand]);

  const updateBrand = useCallback(async (patch) => {
    const normalized = normalizeBrandConfig(patch, DEFAULT_BRAND_CONFIG);
    await saveSchoolProfileSettings(normalized);
    setBrand(normalized);
    writeCachedBrand(normalized);
    applyBrandToDocument(normalized);
    return normalized;
  }, []);

  const resetBrand = useCallback(async () => {
    const defaults = normalizeBrandConfig(DEFAULT_BRAND_CONFIG, DEFAULT_BRAND_CONFIG);
    await saveSchoolProfileSettings(defaults);
    setBrand(defaults);
    writeCachedBrand(defaults);
    applyBrandToDocument(defaults);
    return defaults;
  }, []);

  return (
    <BrandContext.Provider value={{ brand, loading, updateBrand, resetBrand, refreshBrand }}>
      {children}
    </BrandContext.Provider>
  );
}

export function useBrand() {
  const ctx = useContext(BrandContext);
  if (ctx) return ctx;
  return {
    brand: DEFAULT_BRAND_CONFIG,
    loading: false,
    updateBrand: async (next) => next,
    resetBrand: async () => DEFAULT_BRAND_CONFIG,
    refreshBrand: async () => {}
  };
}
