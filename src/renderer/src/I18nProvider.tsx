import { useCallback, useEffect, useMemo, useState } from 'react'
import { I18nContext, LANG_STORAGE_KEY, initialLang, makeI18n, type Lang } from './i18n'

function readSaved(): string | null {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY)
  } catch {
    return null
  }
}

export function I18nProvider({
  initial,
  children
}: {
  /** Fixed starting language (tests); otherwise the saved choice or the system language. */
  initial?: Lang
  children: React.ReactNode
}): React.JSX.Element {
  const [lang, setLangState] = useState<Lang>(
    () => initial ?? initialLang(navigator.language, readSaved())
  )
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try {
      localStorage.setItem(LANG_STORAGE_KEY, l)
    } catch {
      /* not remembered */
    }
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])
  const value = useMemo(() => makeI18n(lang, setLang), [lang, setLang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
