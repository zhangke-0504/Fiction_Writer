## MODIFIED Requirements

### Requirement: Verify a consistent version before publishing

导入 SHALL 在独立暂存区重建稿件和新书历史，核对源 ZIP 是否变化、文件清单、内容修订与结构化身份后一次发布。正式发布前禁止通过作品 ID、书库或 Harness 访问半成品。

受理 ZIP 导入时 SHALL 记录所选普通文件的身份、大小、最后写入时间和状态变更时间，不得为受理而扫描归档或计算整包摘要。开始读取归档之前 SHALL 核对所选路径与实际打开的文件。仅在 Windows 上，若能确认仍是同一普通文件，设备、文件 ID、创建时间、大小及最后写入时间均未变化，系统 MUST NOT 仅因受理后状态变更时间（`ctimeNs`）不同而拒绝首读。其他平台保持严格的源文件标记核对。源文件消失、不再是普通文件、身份不符、大小或最后写入时间变化时 MUST NOT 改用当前文件继续导入。

导入采用首次读取归档前核实的实际文件版本，而非受理时的字节快照。读取结束、暂存核验完成和正式发布前 SHALL 对照这一版本严格复核，包括状态变更时间。检测到来源变化或无法核实读取版本时 MUST NOT 发布，不得用重新采样的版本或受理时的标记替代读取版本。

ZIP 导出 SHALL 核对作品位置、全部受管稿件清单及修订，取得一致的已保存快照后从该快照生成文件。准备期间遇到并发变化只能有限重试，无法确认一致性时导出失败，MUST NOT 延迟或撤销正常保存来完成导出。导出 SHALL 在目标同目录写入并校验临时文件，核对最终目标仍符合用户确认时的状态后发布。

#### Scenario: Import a renamed ZIP despite a Windows status time change before reading

- **WHEN** 作者在 Windows 将刚导出的合法 ZIP 改名后立即导入，受理到首读之间只有 `ctimeNs` 变化，实际读取版本自此保持稳定
- **THEN** 导入成功且只发布一部新作品，不在暂存核验或发布前因同一次时间差异报 `changed`
- **AND** 前次任务结束后再次导入仍生成另一部独立作品，两次均保留稿件与书内关联，原书和源 ZIP 未被更改

#### Scenario: Reject a different source before the first read

- **WHEN** ZIP 已受理但尚未读取，源文件被移走、换为同名同大小且最后写入时间相同的另一文件，或原文件被等长改写且最后写入时间改变
- **THEN** 任务报告来源变化，不读取替代版本来完成任务，不发布新书，不遗留任务占位
- **AND** 即使路径初查通过，实际打开的文件与所选身份不符也不得用于导入

#### Scenario: Reject a status-only difference after the read version is fixed

- **WHEN** 首读版本已确定，读取结束、暂存核验后或发布前的任一复核发现与该版本相比只有 `ctimeNs` 不同
- **THEN** 即使在 Windows 上，任务也以 `changed` 失败，不发布、不自动重试，清理本任务的暂存并释放队列
- **AND** 即使发布前的标记恰好再次等于受理标记，也不能用它推翻与实际读取版本的差异

#### Scenario: Require the verified read version for publication

- **WHEN** ZIP 稿件与历史已暂存，但没有可核实的读取版本，或读取完成后源路径在发布前被同名文件替换
- **THEN** 不以当前路径重新建立基准，不产生正式作品或发布通知，不影响其他任务

#### Scenario: Change a non-chapter document during export

- **WHEN** 准备快照时作者重排章节、Harness 修改伏笔或外部程序增删主体，快照确认后又保存了新大纲
- **THEN** 只发布同一已核实版本的完整 ZIP，确认后的改动保留在原书且不混入 ZIP。持续冲突、作品移走或文件不可读时明确失败，原书可继续写作

#### Scenario: Publish one book or none

- **WHEN** 新书仍在暂存，随后导入成功，或源包改变、写入最后一个文件失败、正式目录被占用
- **THEN** 暂存期间不能按新 ID 打开稿件。成功只产生一次正式发布，失败不留下可用半成品或永久占位，不覆盖同名书

#### Scenario: Protect the selected destination

- **WHEN** 导出目标在确认后被创建、修改或替换，或者临时文件写入、关闭或校验失败
- **THEN** 不覆盖或删除现有目标，不报告成功，可在处理原因后重试
