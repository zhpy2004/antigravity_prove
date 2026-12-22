import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { I18nContext, initialLang, makeI18n, type Lang } from './i18n'

/**
 * Holds the UI language. In the app it follows the `lang` setting (`pref`), and switching
 * saves the choice through `onChange`; without `onChange` (tests, previews) it switches locally.
 */
export function I18nProvider({
  initial,
  pref,
  onChange,
  children
}: {
  /** Fixed starting language (tests). */
  initial?: Lang
  /** The saved preference: 'system' follows the system language. */
  pref?: 'system' | Lang
  onChange?: (lang: Lang) => void
  children: React.ReactNode
}): React.JSX.Element {
  const [local, setLocal] = useState<Lang | null>(initial ?? null)
  const lang = local ?? initialLang(navigator.language, pref && pref !== 'system' ? pref : null)
  const setLang = useCallback(
    (l: Lang) => {
      if (onChange) {
        setLocal(null)
        onChange(l)
      } else setLocal(l)
    },
    [onChange]
  )
  useLayoutEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])
  const value = useMemo(() => makeI18n(lang, setLang), [lang, setLang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
