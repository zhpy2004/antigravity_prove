import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { FilePreviewContext } from '../../src/renderer/src/file-links'

test('a table with raw spaces in local file URLs renders the labels and breaks, keeping the exact target', async () => {
  const open = vi.fn()
  const user = userEvent.setup()
  const text = [
    '| 序号 | 生成文件路径 | 源文件路径 |',
    '| --- | --- | --- |',
    '| 1 | [报告.docx](file:///C:/实习 -2307/中文 (终稿).docx)<br>`C:\\实习 -2307\\中文 (终稿).docx` | [模板.doc](file:///C:/实习 -2307/模板.doc)<br />签名：[电子签名.png](file:///C:/实习 -2307/电子签名.png) |'
  ].join('\n')
  render(
    <FilePreviewContext.Provider value={open}>
      <Markdown text={text} />
    </FilePreviewContext.Provider>
  )
  const table = screen.getByRole('table')
  const links = within(table).getAllByRole('link')
  expect(links.map((el) => el.textContent)).toEqual(['报告.docx', '模板.doc', '电子签名.png'])
  expect(table.querySelectorAll('br')).toHaveLength(2)
  expect(table.textContent).not.toMatch(/file:\/\/|<br/i)
  expect(table.querySelector('code')?.textContent).toBe('C:\\实习 -2307\\中文 (终稿).docx')
  expect(open).not.toHaveBeenCalled()
  await user.click(links[0])
  expect(open).toHaveBeenCalledWith({ path: 'C:\\实习 -2307\\中文 (终稿).docx' }, links[0])
})

test('repairs multiple local links without consuming neighbours, valid links or line numbers', () => {
  const text =
    '[A](file:///D:/my docs/nested (v1 (2)).ts#L12) [B](E:/a b/第二份.md)<BR/>[C](file:///C:/a%20b/c.txt) [D](https://example.com/path)'
  const { container } = render(<Markdown text={text} />)
  expect(screen.getByRole('link', { name: 'A' })).toHaveAttribute(
    'title',
    'D:\\my docs\\nested (v1 (2)).ts'
  )
  expect(screen.getByRole('link', { name: 'B' })).toHaveAttribute('title', 'E:\\a b\\第二份.md')
  expect(screen.getByRole('link', { name: 'C' })).toHaveAttribute('title', 'C:\\a b\\c.txt')
  expect(screen.getByRole('link', { name: 'D' })).toHaveAttribute(
    'href',
    'https://example.com/path'
  )
  expect(container.querySelectorAll('br')).toHaveLength(1)
})

test('keeps code, escaped examples, incomplete links and arbitrary HTML inert', () => {
  const example = '[文件](file:///C:/my docs/a.txt)<br>'
  const text = [
    '`' + example + '`',
    '',
    '```md',
    example,
    '```',
    '',
    '\\[示例](file:///C:/my docs/sample.txt)',
    '',
    '![图片](file:///C:/my docs/pic.png)',
    '',
    '未完成 [报告](file:///C:/my docs/a.txt',
    '',
    '普通文本 <br onclick="alert(1)"> <img src="bad"> <script>alert(1)</script>'
  ].join('\n')
  const { container } = render(<Markdown text={text} />)
  expect([...container.querySelectorAll('code')].map((el) => el.textContent?.trim())).toEqual([
    example,
    example
  ])
  expect(container.querySelector('a,br,img,script')).toBeNull()
  expect(container).toHaveTextContent('未完成 [报告](file:///C:/my docs/a.txt')
})
