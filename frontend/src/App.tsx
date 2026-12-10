import { useEffect, useState } from 'react'
import { Chat } from './Chat'
import { History } from './History'
import { Launcher } from './Launcher'
import { Login } from './Login'
import { navigate, subscribeToLocation } from './router'
import { productByKey } from './site/catalog.ts'
import { ContentPage, NotFound } from './site/ContentPage'
import { CompareView } from './site/Compare'
import { Landing } from './site/Landing'
import { pageByPath, realPathOf } from './site/pages.ts'
import { ProductPage } from './site/ProductPage'
import { COMPARE_PATH } from './site/compareStore.ts'
import { Shop } from './site/Shop'
import { SiteLayout } from './site/SiteLayout'

export function App() {
  const [path, setPath] = useState(() => window.location.pathname)

  useEffect(() => subscribeToLocation(() => setPath(window.location.pathname)), [])

  const known = path === '/' || path === '/chat' || path === '/login' || path.startsWith('/history') || path === '/site' || path.startsWith('/site/')

  useEffect(() => {
    // неизвестный адрес — на главную без записи в историю
    if (!known) navigate('/', true)
  }, [known])

  if (path === '/login') return <Login />
  if (path.startsWith('/history')) return <History />
  // Одна оболочка на все страницы витрины: виджет и диалог переживают переход между страницами.
  if (path === '/site' || path.startsWith('/site/')) return <SiteLayout path={path}>{sitePage(path)}</SiteLayout>
  if (path === '/chat') return <Chat />
  if (path === '/') return <Launcher />
  return null
}

function sitePage(path: string) {
  if (path === '/site/shop' || path === '/site/shop/') return <Shop key={path} />
  if (path.replace(/\/+$/, '') === COMPARE_PATH) return <CompareView key={path} />
  if (path.startsWith('/site/shop/')) {
    const product = productByKey(decodeURIComponent(path.slice('/site/shop/'.length).replace(/\/+$/, '')))
    return product ? <ProductPage key={path} product={product} /> : <NotFound />
  }
  if (path.startsWith('/site/')) {
    const page = pageByPath(realPathOf(path) ?? '')
    return page ? <ContentPage key={path} page={page} /> : <NotFound />
  }
  return <Landing />
}
