# Weekend

个人博客，中文 / 日本語双语，线上地址：<https://sunnyrx.com>

主题基于 [Fuwari](https://github.com/saicaca/fuwari) 做了大量修改，已经不是模板原样。

## 背景

这个博客从 2015 年 12 月写到现在，最早的一篇是 2015-12-20 的 Cocos2d-x 笔记。原来的 Jekyll / Hux 主题用了十年，之后想换成更现代的构建方式，但不想丢掉 Hux 那种简洁、以阅读为中心的版式——所以迁到 Astro 7 + Fuwari，再把界面收敛回接近 Hux 的克制风格。

## 和上游的差异

- **双语**：中文文章在 `src/content/posts/`，日语文章在 `src/content/posts/ja/`，通过 `translationKey` 互相关联；导航、界面文案、日期与阅读时长都按语言切换。
- **主题**：卡片改成细描边、分类只显示纯数字、标签改成镂空描边、去掉标题前的强调竖条；首页正文不再压在头图上。
- **旧地址迁移**：42 条 Jekyll 时期的 `/YYYY/MM/DD/...` 链接和更早站点的无日期旧地址别名（`/simple-to-use-frp/`）用静态跳转页承接，保留查询参数和章节锚点；关闭 JavaScript 时使用 meta refresh。跳转页带有 `noindex` 和指向新地址的 canonical。
- **SEO**：每页自指 canonical、中日文 hreflang（含 `x-default`）、sitemap 只收内容页、robots 不屏蔽静态资源。
- **部署**：GitHub Actions 构建并发布到 GitHub Pages。
- **清理**：移除了上游自带的模板文档、issue 模板与 Vercel 配置。

## 本地开发

```bash
pnpm install
pnpm dev      # 本地开发
pnpm check    # 类型检查
pnpm build    # 构建并生成 Pagefind 搜索索引
```

## 常用位置

| 路径 | 用途 |
| --- | --- |
| `src/config.ts` | 站点信息、导航、个人资料与社交链接 |
| `src/content/posts/` | 中文文章 |
| `src/content/posts/ja/` | 日语文章 |
| `src/data/legacy-redirects.ts` | 旧地址到新地址的映射 |
| `src/data/legacy-slug-redirects.ts` | 更早站点的无日期旧地址别名 |
| `src/styles/` | 主题变量与全局样式 |

## 许可

- 文章内容：CC BY-NC-ND 4.0
- 主题代码：沿用 Fuwari 的 MIT 许可，见 `LICENSE`
