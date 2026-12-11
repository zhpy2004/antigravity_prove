import { StrictMode, useContext } from 'react'
import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { CodeInk } from '../../src/renderer/src/components/CodeInk'
import { WorkspaceDesign } from '../../src/renderer/src/design/WorkspaceDesign'
import { UxStudyContext } from '../../src/renderer/src/ux-study-context'

function Sample() {
  const commands = useContext(UxStudyContext)
  return (
    <>
      {commands && <button>Commands</button>}
      <code>
        <CodeInk text="const count = 1" language="ts" />
      </code>
    </>
  )
}

test('the desktop default activates the approved design and the prototype can switch in place', () => {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }))
  try {
    const view = render(
      <StrictMode>
        <WorkspaceDesign>
          <Sample />
        </WorkspaceDesign>
      </StrictMode>
    )
    expect(document.documentElement.dataset.visual).toBe('on')
    expect(view.getByRole('button', { name: 'Commands' })).toBeInTheDocument()
    expect(view.container.querySelector('.code-keyword')).toHaveTextContent('const')
    const code = view.container.querySelector('code')
    view.rerender(
      <StrictMode>
        <WorkspaceDesign version="original">
          <Sample />
        </WorkspaceDesign>
      </StrictMode>
    )
    expect(document.documentElement.dataset.material).toBe('original')
    expect(view.queryByRole('button')).toBeNull()
    expect(view.container.querySelector('.code-keyword')).toBeNull()
    expect(view.container.querySelector('code')).toBe(code)
    expect(code).toHaveTextContent('const count = 1')
    view.unmount()
    expect(document.documentElement).not.toHaveAttribute('data-visual')
  } finally {
    vi.unstubAllGlobals()
  }
})
