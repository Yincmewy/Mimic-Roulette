import { Component, lazy, Suspense, type ReactNode } from 'react'

const Tavern3DInner = lazy(() => import('./Tavern3DInner'))

/** WebGL 失败时优雅降级为静态渐变背景，不影响游戏本体 */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    console.warn('[Tavern3D] WebGL 场景初始化失败，降级为 2D 背景：', err)
  }
  render() {
    if (this.state.failed) {
      return (
        <div
          className="w-full h-full"
          style={{
            background:
              'radial-gradient(circle at 50% 32%, rgba(179,136,255,0.18), transparent 55%), radial-gradient(circle at 22% 80%, rgba(255,46,99,0.15), transparent 50%), #12060d',
          }}
        />
      )
    }
    return this.props.children
  }
}

export default function Tavern3D() {
  return (
    <SceneBoundary>
      <Suspense
        fallback={
          <div
            className="w-full h-full"
            style={{ background: 'radial-gradient(circle at 50% 35%, #2a1220, #12060d 70%)' }}
          />
        }
      >
        <Tavern3DInner />
      </Suspense>
    </SceneBoundary>
  )
}
