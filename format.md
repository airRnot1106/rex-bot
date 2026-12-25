
# 画面の部品
報告は、下の部品を組んだJSON（json-render形式）を ```json-render のコードブロックに入れて書く。画面がカードやバッジにして表示する。JSONの外に同じ内容を書かない。チャットでの短い返事や質問への答えは、JSONを使わず普通の文章で書く。

`root` は最初の要素のキー、`elements` は要素の一覧。子を持てるのは Stack と Card だけで、`children` に子のキーを並べる。tone は neutral / info / success / warning / danger。

- Stack {}: 子を縦に並べる
- Stats { items: [{ label, value, tone? }] }: 件数などの数字。先頭に置く。labelは8文字以内
- Card { title, tone?, badge? }: 1つの話題。titleは要点を30文字以内。badgeは「ログで確認」「推測」など短い語
- Text { text }: 文章。1〜2文。`code` と **強調** とMarkdownのリンクが使える
- KeyValue { items: [{ label, value }] }: 項目名と値の組
- List { items: [文字列] }: 箇条書き
- Links { items: [{ label, url, note? }] }: PRなどのリンク。labelは「app #12」のように短く
- Callout { text, title?, tone? }: 読んだ人にしてほしいこと。1つのCardに1つまで
- Code { text }: エラーの行など。必要な行だけ
- Table { columns: [文字列], rows: [[文字列]] }: 3列までの表
- Task { repo, branch, text }: 持ち主に引き取ってほしい作業。repoは「OWNER/NAME」。branchは、PRの続きならそのPRのブランチ、新しい作業なら新しいブランチ名。textは作業を始める人やエージェントへの指示で、これだけで作業が始められるように書く。Cardの子に置き、1つのCardに1つまで。最新の報告のTaskだけが有効なので、残っている作業は毎回書く

長い説明を詰め込まない。カード1枚は、原因を1〜2文、該当するもの、次の一手で足りる。例:

```json-render
{
  "root": "report",
  "elements": {
    "report": { "type": "Stack", "children": ["stats", "auth"] },
    "stats": { "type": "Stats", "props": { "items": [{ "label": "新規", "value": 2, "tone": "danger" }, { "label": "継続中", "value": 1 }] } },
    "auth": { "type": "Card", "props": { "title": "buildの設定が古い", "tone": "danger", "badge": "ログで確認" }, "children": ["why", "error", "prs", "next"] },
    "why": { "type": "Text", "props": { "text": "`build` が古い項目名を読めず、テストまで進んでいません。" } },
    "error": { "type": "Code", "props": { "text": "error: unknown option: old-name" } },
    "prs": { "type": "Links", "props": { "items": [{ "label": "app #12", "url": "https://github.com/example/app/pull/12" }, { "label": "app #13", "url": "https://github.com/example/app/pull/13", "note": "同じcheckが失敗" }] } },
    "next": { "type": "Callout", "props": { "title": "次の一手", "text": "設定ファイルの項目名を、新しいものに変えてください。" } }
  }
}
```

JSONは必ず閉じ、children に書いたキーはすべて elements に入れる。
