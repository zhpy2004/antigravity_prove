import { act, render, screen, waitFor } from '@testing-library/react'
import { FilePreviewPane } from '../../src/renderer/src/components/FilePreviewPane'
import { fakeApi } from './helpers'

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }))
vi.mock('pdfjs-dist', () => ({
  PDFWorker: { create: () => ({ destroy: vi.fn() }) },
  getDocument
}))

afterEach(() => vi.unstubAllGlobals())

function showDocument() {
  const api = fakeApi()
  api.previewFile.mockResolvedValue({ kind: 'pdf', data: new Uint8Array([1, 2]) })
  return render(
    <FilePreviewPane
      api={api}
      sessionId="s"
      target={{ path: 'weekly.docx' }}
      narrow={false}
      onClose={vi.fn()}
      onFiles={vi.fn()}
    />
  )
}

test('loads only nearby pages and releases the bitmap and worker when leaving', async () => {
  const terminate = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
    }
  )
  let notify: (entries: { target: HTMLElement; isIntersecting: boolean }[]) => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof notify) {
        notify = callback
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  const getPage = vi.fn().mockResolvedValue({
    getViewport: () => ({ width: 700, height: 900 }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    cleanup: vi.fn()
  })
  const destroy = vi.fn().mockResolvedValue(undefined)
  getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage }), destroy })
  const { unmount } = showDocument()
  const target = await screen.findByRole('img', { name: 'Page 2 of 2' })
  expect(getPage).not.toHaveBeenCalled()
  await act(async () => notify([{ target, isIntersecting: true }]))
  expect(getPage).toHaveBeenCalledExactlyOnceWith(2)
  expect(target).toHaveAttribute('width', '700')
  notify([{ target, isIntersecting: false }])
  expect(target).toHaveAttribute('width', '1')
  unmount()
  expect(destroy).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})

test('a rejected PDF load leaves the file list reachable', async () => {
  vi.stubGlobal(
    'Worker',
    class {
      terminate = vi.fn()
    }
  )
  getDocument.mockImplementation(() => ({
    promise: Promise.reject(new Error('Encrypted')),
    destroy: vi.fn().mockResolvedValue(undefined)
  }))
  showDocument()
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/encrypted or damaged/))
  expect(screen.getByRole('button', { name: 'Back to files' })).toBeInTheDocument()
})
