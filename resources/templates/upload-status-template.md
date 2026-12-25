# 上传后状态 · {{title}}

> 生成：{{generatedAt}} · 输出目录：{{outDir}}
> 模板：`resources/templates/upload-status-template.md`（占位符 `{{...}}` 由 `scripts/upload-status.mjs` 填充）

## 一、总览

| 项 | 结果 | 状态 |
|---|---:|---|
| 发票 | **{{invoiceCount}} 张 / ¥{{invoiceAmount}}** | — |
| 上传成功 accepted | **{{accepted}}** | {{acceptedStatus}} |
| 被占用 occupied | {{occupied}} | {{occupiedStatus}} |
| 其他失败 | {{otherFail}} | {{otherFailStatus}} |
| 佐证材料投送 | **{{sent}} / {{materialCount}}** | {{sentStatus}} |
| 最终核对（未核 {{unchecked}} 张） | **{{verifyOk}} / {{verifyTotal}}** | {{verifyStatus}} |
| 重核 | {{recheckOk}} / {{recheckTotal}} | {{recheckStatus}} |
| 票夹快照 | {{walletCount}} 张 | — |

## 二、上传判定

| 判定 | 张数 |
|---|---:|
{{verdictTable}}

## 三、佐证投送（按类型）

| 附件类型 | 张数 |
|---|---:|
{{categoryTable}}

## 四、核对结果

- 首轮：通过 {{firstOk}} / {{firstTotal}}
- 重核：通过 {{recheckOk}} / {{recheckTotal}}
- 展示类告警（不拦）：{{warns}}
- 住宿清单自查：{{hotelSummary}}
- 补录备注：{{note}}

## 五、缺口 / 待确认

{{gaps}}

## 六、当前状态

- 阶段：{{stage}}
- 下一步：{{next}}
- ⛔ **未提交**：上传后状态只是上传段终点；后续还要走 票夹勾选 → 跳转报销（选下一级流转人）→ 填报销单 → 决算表 → 提交前检查。最终「提交」由人点，脚本不含提交入口。
