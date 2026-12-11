---
name: soc-hmi-redesign
description: Redesign the MES SOC module using machine-specific HMI digital replicas, permanent cell identities, photo-based parameter extraction and deterministic validation.
argument-hint: "[implement|audit|verify] [machine|all]"
disable-model-invocation: true
---

# SOC HMI Redesign

# 第一部分：任务定义

你现在负责重新设计 Samefeeling/MES 项目中的 SOC 模块。

目标分支：

claude/soc-module

请首先阅读当前项目代码、SOC 文档、已有的 SOC Skill、
机器模板、照片识别程序和数据存储结构。

本任务已经经过独立代码审计，确认现有设计存在系统性问题。

本次任务需要实际修改代码、重构数据结构、建立自动化测试、
验证真实照片和更新技术文档。

不能仅仅提供建议。
不能仅仅修补几个正则表达式。
不能仅仅修改前端显示。
不能在没有验证的情况下宣布完成。

默认执行 implement all。

如果收到 audit 参数，仅执行检查。
如果收到 verify 参数，执行完整验收。
如果指定机器名称，优先完成该机器，共用逻辑仍须执行全量回归。

---

# 第二部分：用户的真实业务需求

SOC 的最终目标是建立每台注塑机的数字化 HMI。

工人拍摄机器实际操作屏幕后，系统应将照片中的设定值
准确地还原到模拟的机器操作屏幕中。

用户查询某个模具、某台机器、某个产品的 SOC 时，
应该能够看到与真实机器高度一致的操作页面。

包括：

- 相同的页面结构
- 相同的页面名称
- 相同的导航顺序
- 相同的参数名称
- 相同的参数位置
- 相同的单位
- 相同的阶段排列方向
- 相同的合并单元格
- 相同的启用和禁用状态
- 相同的设备分类
- 相同的参数逻辑
- 尽可能接近的颜色和视觉比例

有经验的调机人员应该能够直接找到参数，
无需重新学习另一套参数查询方式。

系统必须做到：

打开 SOC
→ 选择模具
→ 选择机器
→ 选择产品或历史记录
→ 直接查看还原后的机器 HMI

核心原则：

每台机器拥有固定的 HMI。
每个参数拥有固定的位置。
每次拍照只更新参数值。
参数值不得改变 HMI 结构。

---

# 第三部分：已经确认的审计结果

## 3.1 审计基线

Repository:

Samefeeling/MES

Branch:

claude/soc-module

Audited commit:

cee6016037edf53b4a58c97aa0db27ef4e3705c8

如果当前分支已经发生变化，请先检查最新代码。

已经解决的问题不得重新引入。
未解决的问题必须继续处理。

## 3.2 已经实际运行的测试结果

之前的独立审计对所有活动机器的静态 HMI 参数格子
逐个注入了带有准确参数 ID 的模拟照片数据。

结果如下：

| Machine | Static Cells | Failed |
|---------|--------------|--------|
| 1600T   | 216          | 0      |
| Batt1   | 299          | 26     |
| Batt2   | 264          | 0      |
| 550T    | 160          | 0      |
| 850T    | 160          | 0      |
| 1300T   | 422          | 1      |
| 320T    | 146          | 0      |
| TOTAL   | 1667         | 27     |

150T 和 125T 尚未拥有独立的真实 HMI 模板。

650T 已退役，保留历史查询功能。

注意：

1667 个格子仅代表已经定义的静态参数格子。

这个测试没有覆盖：

- 所有动态阶段参数
- 所有辅助设备
- 实际照片 OCR
- 屏幕透视校正
- 真实前端 DOM
- 实际生产环境

不能将静态测试通过率解释为照片识别准确率。

---

## 3.3 已确认问题 A：外围设备抢占机器参数

重点检查：

src/ui/soc.ts
src/core/soc-layout.ts

重点函数：

screenModel()
auxPages()
Resolver.msRows()
Resolver.ms()
resolvePages()

现有问题：

系统在处理机器自身的固定参数格之前，
先执行了外围设备参数匹配。

例如：

B1.VG.VG01_DLY_TIME

虽然已经明确标记这个参数属于 Batt1 的 Valve Gate 页面，
但外围 Valve Gate Controller 仍然可能通过文字匹配
提前取走这个参数。

主机页面随后将它排除。

最后可能发生：

- 主机对应格子为空
- 外围控制器对应格子也为空
- 原始数据仍然存在
- 审计程序错误地认为该参数已经被处理

已确认受影响的 Batt1 参数包括：

B1.VG.VALVE_GATE
B1.VG.HYD

以及 VG01 到 VG08 各自的：

- Select
- Delay Time
- Act Time

共计 26 个参数。

1300T 已确认受影响参数：

T13.INJ.VALVE_GATE_0_TIME

共计 1 个。

解决要求：

任何拥有有效固定参数 ID 的读数，
必须优先按照其参数 ID 进行路由。

机器自身的参数不得被外围设备通过文字匹配取走。

辅助设备必须拥有独立的命名空间和设备身份。

已经标记未知 ID 的数据进入待复核流程，
禁止重新进行模糊匹配。

---

## 3.4 已确认问题 B：旧标准覆盖新照片

重点检查：

src/core/soc-layout.ts

Resolver.cellBody()
Resolver.byId()
Resolver.sameOnScreen()

现有代码优先检查标准数据列，
然后才处理拥有准确参数 ID 的照片数据。

已经实际复现：

Machine: Batt1

Parameter:

B1.MOLD.COUNT

Existing standard:

EjectorCount = 2

New photo:

B1.MOLD.COUNT = 5

Actual displayed value:

2

Expected photo value:

5

解决要求：

当用户查看最新照片快照时，
应该显示真实照片读取到的 5。

如果正式批准标准仍然是 2，
必须清楚区分标准值与最新照片值。

不能为了修复显示问题而直接覆盖经过批准的标准。

---

## 3.5 已确认问题 C：相同 ID 的不同名称产生重复记录

重点检查：

src/core/soc.ts

readProposals()
socDiff()
applyChanges()

目前 machine_specific 数据仍然大量使用
完整的文字标签作为存储键。

例如：

Old > Count @B1.MOLD.COUNT = 2

Mold & Ejector > Count @B1.MOLD.COUNT = 5

虽然二者属于同一个参数 ID，
但系统可能同时保留两条不同的文字记录。

随后 byId() 读取先插入的旧值。

实际结果：

旧值 2 显示在网格中。
新值 5 没有正确显示。

解决要求：

参数身份必须由永久 ID 决定。

名称仅仅是显示属性。

同一个参数的不同文字表达必须能够归一化。

同一批次存在冲突时不得静默选择任意值。

---

## 3.6 已确认问题 D：历史数据补值覆盖当前照片

重点检查：

src/ui/soc.ts

completed()
screenKeys()

src/core/soc-layout.ts

carryOver()

现有历史补值逻辑可能将旧的标准列重新加入当前数据，
并因为列优先规则遮挡新照片值。

已经实际复现：

Current photo:

B1.MOLD.COUNT = 5

Historical record:

EjectorCount = 2

Displayed value:

2

Expected photo value:

5

解决要求：

历史补值只能填充真正缺失的参数。

必须先将所有输入转换为统一参数 ID，
再判断是否缺失。

历史数据不得通过不同名称、不同列或者不同别名
覆盖当前照片已经读取到的参数。

历史补值必须具有明确来源和视觉标记。

---

## 3.7 已确认问题 E：More on this screen

检查现有代码、部署版本、离线查询程序和 SOC Skill。

在审计提交中，Claude 已经开始移除 More 列表，
并加入固定参数 ID。

但是仍然保留：

- 正则表达式匹配
- 文字名称匹配
- Other values
- 部分动态参数列表
- 旧模板兼容逻辑

需要进一步检查：

- 当前 MES 使用的实际模板
- 生产环境部署版本
- 浏览器缓存版本
- SharePoint Export/layouts.json
- SOC Skill 的 assets/hmi_layouts.json
- 办公室电脑生成的离线查询页面
- 读图脚本输出的 read.json

禁止在没有核实的情况下认定全部问题已经解决。

---

## 3.8 已确认问题 F：当前审计存在缺陷

重点检查：

scripts/soc-screen-audit.ts

auditPhotos()

当前审计可能仅仅检查：

某个参数是否被某个页面接收。

它没有完整验证：

- 参数是否进入正确的机器
- 参数是否进入正确的页面
- 参数是否进入正确的格子
- 参数是否实际显示
- 参数是否显示了正确的数值
- 单位是否正确
- 是否被历史数据覆盖
- 是否被错误分配给辅助设备
- 是否被错误重复显示

必须重新设计审计系统。

任何参数只有在正确位置显示正确数值时，
才能视为成功。

---

# 第四部分：重新设计整体架构

目标架构：

Machine Registry
    ↓
Versioned HMI Templates
    ↓
Permanent Parameter Dictionary
    ↓
Photo Identification
    ↓
Screen Alignment
    ↓
Cell Extraction
    ↓
Validation
    ↓
Immutable Photo Snapshot
    ↓
SOC Standard Resolution
    ↓
HMI Rendering
    ↓
Independent Verification

每个阶段必须拥有明确的数据输入、输出和验证规则。

建议将现有过度集中的解析逻辑拆分为独立职责。

可能的目录结构：

src/core/soc/
    machine-registry.ts
    template-registry.ts
    parameter-registry.ts
    cell-resolver.ts
    photo-snapshot.ts
    value-resolution.ts
    legacy-mapping.ts
    validation.ts
    audit.ts

src/ui/soc/
    hmi-renderer.ts
    hmi-navigation.ts
    hmi-cell.ts
    snapshot-view.ts
    standard-view.ts
    review-queue.ts

src/dal/soc/
    templates/
    mappings/
    snapshots/

以上目录属于建议结构。

请根据现有项目实际情况决定如何实施，
避免不必要的大规模文件移动。

---

# 第五部分：机器 HMI 模板系统

## 5.1 每台机器独立模板

必须分别维护：

1600T
1300T
Batt1
Batt2
850T
550T
320T
150T
125T

650T 保留历史模板。

即使两台机器属于同一个制造商，
也必须分别确认其实际屏幕结构。

允许复用共同组件。

禁止未经真实照片确认就假定两台机器完全一致。

## 5.2 模板必须版本化

每个模板至少包含：

- machineId
- templateVersion
- machineModel
- screenResolution
- pages
- pageNavigation
- blocks
- cells
- parameterDictionary
- calibrationStatus
- referencePhoto
- effectiveDate

示例：

{
  "machineId": "Batt1",
  "templateVersion": "v1",
  "screenResolution": {
    "width": 1024,
    "height": 768
  },
  "pages": [
    {
      "pageId": "MOLD_EJECTOR",
      "title": "Mold & Ejector",
      "navigationOrder": 1,
      "blocks": []
    }
  ]
}

以上分辨率仅作数据结构示例。

必须通过真实机器确认实际分辨率。

当机器软件升级、页面重排或者增加参数时，
建立新模板版本。

旧照片和旧 SOC 必须继续能够按照原来的模板查看。

禁止用新模板强制解释全部旧记录。

---

## 5.3 每个页面固定布局

每个 HMI 页面应定义：

- 标题栏
- 导航栏
- 参数块
- 参数表格
- 单元格
- 行标题
- 列标题
- 单位
- 合并方式
- 阶段顺序
- 参数方向
- 输入框
- 状态灯
- 选择框
- 开关
- 禁用状态
- 实际值区域
- 设定值区域

页面结构由模板决定。

以下行为禁止出现：

- 因为没有数据而删除参数格
- 因为没有数据而移动其他参数
- 因为某一行为空而改变阶段编号
- 因为参数值相同而合并两个不同格子
- 因为参数名称接近而移动数据
- 因为设备关闭而重新排列机器页面
- 因为照片只拍到部分屏幕而重新布局

空白数据应保留在原来的位置。

---

# 第六部分：永久参数 ID

所有真实 HMI 参数必须拥有永久 ID。

示例：

B1.MOLD.COUNT

B1.VG.VG01_DLY_TIME

B1.VG.VG01_ACT_TIME

T13.INJ.VALVE_GATE_0_TIME

参数 ID 是数据的唯一业务身份之一。

显示名称不得成为参数的主键。

禁止使用：

- OCR 原始文字
- AI 临时生成的描述
- 数组下标
- 当前数值
- 正则表达式结果

作为永久参数身份。

建议的数据结构：

{
  "cellId": "B1.VG.VG01_DLY_TIME",
  "machineId": "Batt1",
  "pageId": "VALVE_GATE_1",
  "blockId": "GATE_TABLE",
  "row": 2,
  "column": 2,
  "label": "DLY TIME",
  "unit": "s",
  "dataType": "decimal",
  "role": "setpoint",
  "editable": true,
  "aliases": [
    "Delay Time",
    "DLY",
    "Gate 1 Delay"
  ]
}

每个参数应根据真实情况定义：

- 唯一 ID
- 单位
- 数据类型
- 有效精度
- 显示格式
- 是否属于设定值
- 是否属于监视值
- 是否可以编辑
- 是否允许空白
- 是否拥有启用条件
- 合法值范围
- 历史别名
- 数据来源

任何有效范围必须来自已验证的机器资料或现有业务规则。

禁止凭空编造参数范围。

---

# 第七部分：动态阶段参数

这是重点重构对象。

必须检查：

1300T Injection

1300T Hold

550T Meiki

850T Meiki

其他动态阶段页面

现有动态生成的格子也必须拥有稳定参数 ID。

例如：

T13.INJ.STAGE01.SPEED
T13.INJ.STAGE02.SPEED
T13.INJ.STAGE03.SPEED

T13.INJ.STAGE01.PRESSURE
T13.INJ.STAGE02.PRESSURE

以上名称为新增 ID 设计示例。

已经存在的 ID 应尽量保持兼容。

禁止根据数组索引直接决定阶段身份。

例如真实屏幕：

| Stage 4 | Stage 3 | Stage 2 | Stage 1 |

必须按照机器真实方向还原。

不能自动改成：

| Stage 1 | Stage 2 | Stage 3 | Stage 4 |

同样需要处理：

- 从右向左的注射阶段
- 从左向右的合模阶段
- 反方向的开模阶段
- 分组合并压力格
- 多阶段共用参数
- End Position
- 不同数量的保压阶段
- 禁用阶段
- 不完整的阶段照片

必须区分：

物理位置

工艺阶段编号

参数逻辑身份

这三者不得混为一谈。

---

# 第八部分：照片识别系统重设计

查找当前项目及可访问工作区中的：

soc-sheet-digitizer

intake.py

layout_ids.py

assets/hmi_layouts.json

read.json

job.json

PMDSOC/Export/layouts.json

以及任何现有照片读取程序。

必须明确 MES 和外部读图程序之间的责任边界。

## 8.1 照片处理顺序

第一步：识别机器。

优先使用 job.json、机器编号和上传上下文。

第二步：识别 HMI 页面。

根据经过确认的特征识别：

- 页面标题
- 页面按钮
- 固定标签
- 表格结构
- 屏幕布局
- 锚点
- 机器软件版本

第三步：校正照片。

处理：

- 旋转
- 倾斜
- 梯形透视
- 屏幕边界
- 不同拍摄距离
- 裁切
- 反光
- 遮挡
- 模糊

第四步：匹配模板。

将校正后的照片映射到对应机器、
对应页面和对应模板版本。

第五步：逐格读取。

通过已经定义的单元格区域读取参数。

读取结果直接绑定永久参数 ID。

第六步：验证。

检查：

- 参数位置
- 参数单位
- 参数类型
- 参数精度
- 参数范围
- 相邻单元格
- 是否读取了实际值而非设定值
- 是否误读其他阶段
- 是否越过单元格边界

第七步：保存照片快照。

禁止通过自由生成的参数名称直接决定最终网格位置。

---

## 8.2 照片识别输出格式

建议建立一个版本化的识别协议。

示例：

{
  "schemaVersion": 2,
  "machineId": "Batt1",
  "templateVersion": "v1",
  "pageId": "VALVE_GATE_1",
  "photoId": "PHOTO-001",
  "batchId": "BATCH-001",
  "takenAt": "2026-12-11T10:30:00",
  "observations": [
    {
      "observationId": "OBS-001",
      "cellId": "B1.VG.VG01_DLY_TIME",
      "rawText": "1.20",
      "value": "1.20",
      "unit": "s",
      "status": "read",
      "confidence": 0.99,
      "source": "photo"
    }
  ]
}

以上为协议示例。

真实置信度必须具有可靠依据。

无法量化时允许使用明确的质量状态，
不得捏造精确置信度。

保留原始文字、照片引用和对应区域，
便于后续复核。

---

## 8.3 不确定数据

如果照片中的数值无法可靠读取：

- 保留对应格子
- 标记 uncertain
- 保留照片来源
- 允许用户查看原始区域
- 不得自动填入邻近参数
- 不得通过历史数据猜测当前真实读数
- 不得伪装成已经确认的照片值

如果系统无法确认照片属于哪个页面：

进入待复核队列。

如果机器模板不存在：

进入模板维护队列。

如果机器屏幕发生变化：

进入模板版本确认流程。

如果外部读图 Skill 不在当前工作区：

完成当前 MES 侧可实现的所有工作，
建立输入协议、适配器、模拟样例和契约测试。

明确列出仍需要在外部 Skill 修改的文件和逻辑。

不得假装已经修改不可访问的程序。

---

# 第九部分：SOC 数据模型重新设计

必须清楚区分以下五种数据。

## 9.1 Machine Template

机器的固定 HMI 结构。

独立于：

- 模具
- 产品
- 工单
- 操作工
- 当前参数值

## 9.2 Photo Observation

工人照片中实际读取到的原始观察结果。

保留原始信息。

## 9.3 Photo Snapshot

某一次拍照形成的机器设定快照。

应该可以追溯：

- 模具
- 机器
- 产品
- 工单
- 班次
- 操作人员
- 拍摄时间
- 批次
- 照片
- 模板版本
- 参数值
- 识别状态

照片快照应具有不可变历史。

修改识别结果时保留修订记录。

## 9.4 SOC Standard

正式的机器设定标准。

继续支持：

- Die
- Press
- Part Number
- Revision
- Approval
- Status
- History

不得未经授权改变现有审批规则。

## 9.5 Historical Data

旧记录、纸质 SOC 和历史机器设定。

主要用于：

- 历史查询
- 参数比较
- 辅助补充
- 趋势判断
- 人工复核

不能静默覆盖最新照片。

---

# 第十部分：数值解析优先级

系统必须根据当前查询模式决定数据来源。

## Photo Snapshot View

只显示对应照片批次读取的真实结果。

优先规则：

1. 已确认的本次照片参数
2. 明确标记的人工复核修正
3. 不确定状态
4. 缺失状态

历史值不能伪装成本次照片值。

## Latest Available View

优先显示最新可信的照片读数或有效修正。

缺失时允许使用历史值，
但必须明确标记历史来源、日期和版本。

## Approved Standard View

显示当前经过批准的正式标准。

不能因为新照片进入系统就不加区分地覆盖正式标准。

## Historical View

严格按照所选历史记录显示。

禁止引入未来记录或其他产品的数据。

## Conflict View

如果同一批次、同一参数收到不同的有效读数：

- 保留全部证据
- 显示冲突状态
- 允许查看原始照片
- 进入复核流程
- 记录最终处理结果

禁止通过对象插入顺序决定最终数值。

---

# 第十一部分：彻底解决 More on this screen

正常 SOC 查询页面中禁止存在：

More on this screen

More values on this screen

Other values

Other parameters

Unmapped values

Additional values

以及任何功能相同的临时参数收集列表。

禁止仅仅删除这些标题。

禁止通过隐藏 DOM 实现表面上的零遗漏。

禁止直接丢弃不能定位的数据。

正确处理方法：

已知参数：

进入唯一的固定 HMI 格子。

未知参数：

进入独立的模板维护或数据复核模块。

冲突参数：

在对应格子显示冲突状态。

未知页面：

进入模板维护流程。

纸质 SOC 独有的参数：

通过明确的兼容映射或独立原始记录保存。

真正的工艺备注：

进入 Special Instructions 或对应备注区域。

当用户进行正常 SOC 查询时，
只应该看到真实机器 HMI 和真实辅助设备页面。

管理员需要能够独立查看：

- 未匹配参数
- 低置信度参数
- 未识别页面
- 模板缺失
- 版本冲突
- 数据冲突
- 需要重新拍照的记录

每条未解决数据必须能够被追踪、
修正、重新处理并最终解决。

---

# 第十二部分：辅助设备设计

独立处理：

- Hot Runner
- DME
- Nozzle Heaters
- Eurotherm
- Airmould
- Gas Controller
- Valve Gate Controller
- Robot
- 其他经过确认的附属设备

每个设备拥有自己的：

- deviceId
- templateVersion
- pageId
- cellId
- 数据来源
- 启用状态
- 参数字典

必须明确区分：

机器自带的 Valve Gate 页面

外接的 Valve Gate Controller

机器内置温度控制

外接 DME Hot Runner

机器自身加热区

外部 Nozzle Heater

同样的文字标签不能作为判断设备归属的唯一依据。

保证：

主机 ID 不允许被辅助设备接收。

辅助设备 ID 不允许被主机错误接收。

设备关闭时不得破坏机器页面的数据和布局。

---

# 第十三部分：遗留数据和兼容性

保留现有数据：

PMD_SOC

PMD_SOCRecord

PMD_SOCRead

已有的 SharePoint Lists

已有的历史记录

已有的照片

ValuesJson

MSJson

现有设备配置

现有事件和审批记录

首先检查实际 schema。

建立 Legacy Mapping Adapter。

支持处理：

- 旧标准数据列
- 旧 MachineSpecific 标签
- 旧 SOC-T 照片数据
- 纸质 SOC 表格
- 历史参数别名
- 旧模板 ID
- 字段名称变更
- 单位差异

兼容映射必须做到：

1. 明确机器
2. 明确页面
3. 明确参数身份
4. 明确单位
5. 唯一匹配
6. 保留原始数据

存在歧义时进入复核。

禁止通过相似名称自动认定参数相同。

禁止使用相同数值作为参数相同的证据。

例如两个不同阶段的压力都为 100，
仍然必须保留两个独立参数。

所有生产数据迁移必须先提供：

- Dry Run
- Migration Report
- Conflict Report
- Backup Strategy
- Rollback Strategy

不得自动执行生产数据迁移。

---

# 第十四部分：前端 HMI 还原要求

目标是尽可能真实地还原机器界面。

每个 HMI 页面应依据真实参考照片建立布局。

要求：

- 固定网格结构
- 固定行列关系
- 固定参数区块
- 固定阶段顺序
- 固定页面导航
- 正确单位
- 正确合并单元格
- 正确颜色分类
- 正确禁用状态
- 正确的参数值显示区域

推荐采用：

CSS Grid

固定比例布局

必要时使用 SVG

基于真实屏幕尺寸的统一坐标系统

iPad 使用整体缩放或者适当的画面平移，
维持机器屏幕内部所有元素的相对位置。

禁止使用自动换行导致参数重新排列。

不得因为 iPad 屏幕宽度不同，
将原本同一行的参数移动到下一行。

机器页面不得被响应式布局随意重组。

对于 SOC 额外功能，例如：

- 编辑
- 历史
- 保存
- 版本对比
- 查看原始照片

应尽量放在 HMI 画面外围。

不要对原始机器画面造成不必要的干扰。

建议增加：

Original Photo / Simulated HMI

双视图对照功能。

允许用户查看：

- 原始照片
- 当前还原画面
- 参数来源
- 识别区域
- 历史差异
- 数据修正记录

---

# 第十五部分：强制自动化回归测试

必须在项目中创建或扩展：

tests/soc-layout.test.ts

tests/soc-photo-resolution.test.ts

tests/soc-hmi-roundtrip.test.ts

tests/soc-equipment-routing.test.ts

tests/soc-legacy-mapping.test.ts

tests/soc-snapshot.test.ts

文件名可以按照项目规范调整。

必须执行以下测试。

## Test 1：每个固定参数 ID 的回填

伪代码：

for each active machine:
    for each fixed HMI cell:
        create synthetic photo reading
        assign exact cell ID
        assign test value
        run real resolution pipeline
        locate rendered cell

        assert machine is correct
        assert page is correct
        assert cell ID is correct
        assert value is correct
        assert value appears exactly once
        assert auxiliary device did not claim it
        assert no overflow list contains it

必须至少覆盖审计基线的 1667 个静态参数。

不得通过删除模板参数降低测试分母。

模板升级导致数量变化时，
必须提供明确的迁移记录和等效覆盖证明。

## Test 2：同屏全部参数同时注入

每个参数分配不同的测试值。

验证没有：

- 数值互换
- 行列错位
- 参数冲突
- 数据重复
- 数据丢失
- 外围设备抢占

## Test 3：相同数值的不同参数

多个独立参数同时设置为：

100

验证每个参数仍然显示在独立格子中。

## Test 4：新照片与旧标准

输入：

EjectorCount = 2

New photo:

B1.MOLD.COUNT = 5

验证：

照片视图显示 5。

原批准标准保留 2。

## Test 5：相同 ID 的不同文字名称

输入：

Old > Count @B1.MOLD.COUNT = 2

New photo:

Mold & Ejector > Count @B1.MOLD.COUNT = 5

验证：

最新照片视图显示 5。

同一参数只占用一个格子。

## Test 6：历史补值

输入：

Current photo:

B1.MOLD.COUNT = 5

History:

EjectorCount = 2

验证：

当前照片显示 5。

## Test 7：外围设备抢占

输入：

B1.VG.VG01_DLY_TIME = 1.20 s

验证：

出现在 Batt1 Valve Gate 1 对应格子。

辅助设备不得取走该数据。

分别测试：

- 自动启用外围设备
- 手动启用外围设备
- 手动关闭外围设备
- 没有外围设备记录

## Test 8：未知参数

输入不存在的 ID。

验证：

数据进入复核队列。

正常 HMI 不出现 More 或 Other。

原始数据仍然能够查询。

## Test 9：阶段方向

分别验证：

从左向右

从右向左

不同阶段数量

阶段禁用

合并压力格

中间阶段缺失

## Test 10：零值

验证以下值不会被当作空白：

0
0.0
0.00

## Test 11：单位

验证：

bar
MPa
mm
mm/s
%
s
°C

保留机器实际使用的单位。

禁止未经验证自动换算。

## Test 12：重复上传和乱序

验证：

相同照片重复上传不得产生重复参数。

较旧照片晚到不得覆盖较新可信照片。

## Test 13：编辑保存重新加载

流程：

读取照片
→ 还原 HMI
→ 修改一个参数
→ 保存
→ 关闭页面
→ 重新打开

验证：

修改的参数仍在原格子。

其他参数未移动。

历史记录完整。

## Test 14：页面结构稳定

分别使用：

完整数据

部分数据

空白数据

比较 HMI 页面。

除非机器真实页面本身存在条件显示规则，
否则固定参数的位置不得改变。

## Test 15：真实照片对照

使用人工独立标注的照片作为验收依据。

不能从当前解析函数自动生成期望结果，
再用相同解析函数验证自己。

---

# 第十六部分：审计脚本实现参考

请创建：

scripts/soc-hmi-regression.ts

下面是基于实际审计使用的核心测试逻辑。

根据当前项目代码适配并完善。

必须连接真实的 SOC 页面解析链路。

```typescript
import {
  resolvePages,
  msKeysOf,
  cellId,
  auxPages,
  carryOver
} from '../src/core/soc-layout';

import {
  readProposals,
  applyChanges,
  isRetiredPress
} from '../src/core/soc';

import layoutsJson from '../src/dal/soc-layouts.json';

const L = layoutsJson as any;

function inspect(press: string, view: any) {
  const pages = L.layouts[press].pages;

  const aux = auxPages(L, press, view, {
    today: '2026-12-11',
    dieZones: 0
  });

  const devices = aux.flatMap(
    a => a.blocks.flatMap(b => b.rows.flat())
  );

  const skip = new Set([
    ...devices.flatMap(msKeysOf),
    ...aux.flatMap(a => a.hidden ?? [])
  ]);

  const ms = Object.fromEntries(
    Object.entries(view.ms)
      .filter(([k]) => !skip.has(k))
  );

  const cells = resolvePages(
    pages,
    { ...view, ms }
  )
    .flat()
    .flatMap(b => b.rows.flat())
    .filter(c => c.kind === 'value');

  return {
    devices,
    skip,
    cells
  };
}

let failed = 0;
let total = 0;

const minimum: Record<string, number> = {
  '1600T': 216,
  'Batt1': 299,
  'Batt2': 264,
  '550T': 160,
  '850T': 160,
  '1300T': 422,
  '320T': 146
};

const seenIds = new Set<string>();

for (const [press, layout] of
  Object.entries<any>(L.layouts)) {

  if (
    isRetiredPress(press) ||
    !layout.pages.length
  ) continue;

  const ids: string[] = layout.pages
    .flatMap((p: any) =>
      p.blocks.flatMap((b: any) =>
        (b.rows ?? []).flat()
      )
    )
    .filter((c: any) =>
      typeof c === 'string' &&
      /^(@\S+\s+)?[=~]/.test(c)
    )
    .map((c: string) => cellId(c).id);

  if (ids.length >= (minimum[press] ?? 1)) {
    delete minimum[press];
  }

  let bad = 0;

  for (const id of ids) {

    if (!id || !L.params[id]) {
      throw Error(
        'Missing parameter identity: ' + press
      );
    }

    if (seenIds.has(id)) {
      throw Error(
        'Duplicate parameter ID: ' + id
      );
    }

    seenIds.add(id);

    const key = L.params[id] + ' @' + id;

    const view = {
      values: {},
      ms: {
        [key]: ['1.2']
      }
    };

    const {
      cells,
      devices,
      skip
    } = inspect(press, view);

    const box = cells.find(c => c.id === id);

    const occurrences = cells.filter(
      c => msKeysOf(c).includes(key)
    ).length;

    if (
      box?.value !== '1.2' ||
      !msKeysOf(box).includes(key) ||
      skip.has(key) ||
      occurrences !== 1
    ) {
      const device = devices.find(
        c => msKeysOf(c).includes(key)
      );

      console.error('FAIL', {
        press,
        id,
        actual: box?.value,
        excluded: skip.has(key),
        device,
        occurrences
      });

      bad++;
    }
  }

  console.log({
    press,
    tested: ids.length,
    failed: bad
  });

  total += ids.length;
  failed += bad;
}

console.log({
  total,
  failed
});

const id = 'B1.MOLD.COUNT';

const key = L.params[id] + ' @' + id;

const read: any = {
  record: {
    machine_specific: {
      [key]: ['5']
    }
  }
};

function intake(old: any) {
  return applyChanges(
    old,
    readProposals(old, read)
  );
}

const oldColumn = {
  values: {
    EjectorCount: 2
  },
  ms: {}
};

const scenarios = [
  {
    name: 'Empty standard',
    view: intake({
      values: {},
      ms: {}
    })
  },

  {
    name: 'Existing old standard column',
    view: intake(oldColumn)
  },

  {
    name: 'Same ID with different label',
    view: intake({
      values: {},
      ms: {
        ['Old > Count @' + id]: ['2']
      }
    })
  },

  {
    name: 'Historical carry over',
    view: carryOver(
      {},
      read.record.machine_specific,
      [
        {
          ...oldColumn,
          label: 'older'
        }
      ]
    )
  }
];

for (const scenario of scenarios) {

  const box = inspect(
    'Batt1',
    scenario.view
  ).cells.find(c => c.id === id);

  console.log({
    scenario: scenario.name,
    expected: '5',
    actual: box?.value
  });

  if (box?.value !== '5') {
    failed++;
  }
}

if (Object.keys(minimum).length) {
  console.error(
    'Missing baseline coverage',
    minimum
  );

  failed++;
}

if (failed > 0) {
  process.exitCode = 1;
}
```

注意：

以上脚本用于复现旧架构问题。

重构之后需要将 inspect() 改为调用实际生产代码
所使用的新 screen model 或照片视图解析入口。

如果照片快照已经与正式标准分离，
新回归必须针对对应视图进行断言。

不得为了让测试通过而修改测试预期。

在 package.json 中加入适合项目的执行命令。

例如：

npm run audit:soc:hmi

运行前后分别记录结果。

---

# 第十七部分：已经验证的局部修复参考

原有 auxPages() 可以通过提前保留机器自身的参数 ID，
避免外围设备通过文字匹配取走它们。

以下逻辑在审计基线中已经验证。

```typescript
if (
  Object.keys(view.ms)
    .some(k => idOfKey(k))
) {
  const ids = new Set<string>();

  for (
    const page of pagesFor(layouts, press).pages
  ) {
    for (const block of page.blocks) {
      for (
        const raw of (block.rows ?? []).flat()
      ) {
        const id = raw && cellId(raw).id;

        if (id) {
          ids.add(id);
        }
      }
    }
  }

  view = {
    ...view,
    ms: Object.fromEntries(
      Object.entries(view.ms)
        .filter(([k]) =>
          !ids.has(idOfKey(k))
        )
    )
  };
}
```

这段逻辑位于 auxPages() 创建 Resolver 之前。

审计结果：

修复前：

1667 static cells
27 failed

局部修复后：

1667 static cells
0 failed

但是以下三个测试仍然失败：

- Existing old standard column
- Same ID with different label
- Historical carry over

因此这只是局部修复参考。

不要将其作为整个重构任务的最终解决方案。

最终架构应在统一参数路由阶段完成设备隔离。

---

# 第十八部分：独立真实照片验收

建立一个与业务解析逻辑相互独立的验收系统。

建议目录：

tests/soc-golden/
    fixtures/
    expected/
    rendered/
    reports/

生产照片和导出数据必须放在受保护的本地目录，
不得提交进 Git。

每台机器至少建立以下独立验收信息：

- Machine
- HMI Version
- Page ID
- Reference Photo
- Expected Parameter ID
- Expected Block
- Expected Row
- Expected Column
- Expected Value
- Expected Unit
- Expected State

示例：

{
  "machine": "Batt1",
  "templateVersion": "v1",
  "page": "VALVE_GATE_1",
  "cells": [
    {
      "id": "B1.VG.VG01_DLY_TIME",
      "block": 0,
      "row": 2,
      "column": 2,
      "value": "1.20",
      "unit": "s",
      "state": "read"
    }
  ]
}

期望结果必须来自真实照片的独立人工核对。

实际结果必须来自：

真实识别流程
→ 真实存储流程
→ 重新读取
→ 真实 SOC UI
→ 实际渲染结果

审计程序需要比较：

expected.machine
actual.machine

expected.page
actual.page

expected.cellId
actual.cellId

expected.row
actual.row

expected.column
actual.column

expected.value
actual.value

expected.unit
actual.unit

expected.state
actual.state

任何一项不一致都必须记录。

实际照片验收还需要检查：

- 参数是否显示在正确视觉区域
- 是否越过单元格边界
- 是否发生文字重叠
- 是否出现阶段反转
- 是否有局部布局变形
- 是否存在真实照片中没有的参数
- 是否遗漏真实照片中的参数

程序回归通过和真实照片验收通过必须分别报告。

---

# 第十九部分：实施顺序

## Phase 1：完整审计

检查：

- 当前代码
- 当前模板
- 当前参数字典
- 当前读图 Skill
- 当前数据导入链路
- 当前 SharePoint schema
- 当前历史补值
- 当前辅助设备分配
- 当前 UI 渲染
- 当前离线查询页面

输出问题清单和根因。

运行审计基线。

随后立即继续实施。

## Phase 2：建立统一参数身份

完成：

- Permanent Cell ID
- Parameter Registry
- Template Registry
- Machine Registry
- Legacy Mapping Adapter
- Device Namespace

## Phase 3：Batt1 完整样板机

优先处理 Batt1。

重点：

Mold & Ejector

Valve Gate 1

Function Selection

Air Blow / Screw Ejector

Mold Data

其他所有真实页面

根据最新真实 HMI 照片确认版本。

逐页还原。

逐格确认。

完整打通：

照片
→ 读图
→ 固定 ID
→ 数据保存
→ HMI
→ 查询
→ 历史
→ 编辑
→ 重新加载

## Phase 4：Batt2

重点：

- Barrel Temperature
- Clamp Unit
- Injection
- Metering
- Process Setup
- 合并压力格
- 阶段箭头
- 反方向排列
- Ejector Retract
- 设备归属

根据真实 HMI 确认所有布局。

## Phase 5：1300T

重点：

- Core
- Rotate Core
- Injection
- Injection Settings
- Valve Gates
- Heating
- Nozzle
- Air Valves
- 动态阶段参数

## Phase 6：其他机器

继续处理：

1600T

550T

850T

320T

所有设备页面。

## Phase 7：150T 和 125T

如果没有真实照片：

保留清楚标记的纸质 SOC 模式。

建立所需拍照清单。

不得生成未经确认的假 HMI。

## Phase 8：读图程序同步

确保：

MES Template

SOC Skill Template

Photo Reader

Offline Lookup

Parameter Dictionary

版本一致。

建立自动化检查，
防止不同程序使用不同版本的参数字典。

## Phase 9：全量回归

执行：

npm run typecheck

npm test -- tests/soc

npm run build:mes

npm run audit:soc:hmi

以及当前项目支持的 SOC 集成测试。

如现有项目存在与 SOC 无关的失败，
单独记录并继续 SOC 相关验证。

## Phase 10：文档和交付

更新：

docs/SOC.md

新增或完善：

SOC HMI Architecture

Machine Template Specification

Photo Reading Specification

Parameter Dictionary

Legacy Migration Guide

HMI Calibration Guide

SOC Validation Report

---

# 第二十部分：禁止采用的解决方案

以下行为一律禁止：

1. 通过增加大量正则表达式解决所有错位问题。

2. 通过删除 More 列表掩盖未匹配数据。

3. 通过隐藏 Other 页面宣布问题解决。

4. 删除不能定位的参数。

5. 使用错误的机器模板填充缺少照片的机器。

6. 根据参数数值相同判断为同一个参数。

7. 根据模糊名称自动更改参数位置。

8. 用历史数据覆盖照片读数。

9. 用新照片静默覆盖正式批准标准。

10. 通过减少测试格子数量提升通过率。

11. 通过修改测试期望掩盖错误。

12. 让同一个算法同时生成期望结果和实际结果。

13. 使用未经验证的机器参数范围。

14. 未经确认批量修改生产数据。

15. 未经授权部署到生产环境。

16. 没有查看实际照片就宣布 HMI 已精确还原。

17. 没有执行测试就声明测试全部通过。

18. 只提供设计建议而不实际修改代码。

---

# 第二十一部分：最终验收标准

## A. 模板

每台有真实照片的机器拥有经过验证的独立模板。

每个已确认参数拥有唯一 ID。

所有动态阶段拥有稳定身份。

模板支持版本管理。

## B. 参数定位

已确认参数定位正确率达到 100%。

静态格子回归至少保留原有 1667 个格子的覆盖，
除非有经过验证的模板版本迁移。

错误设备归属数量为 0。

参数重复显示数量为 0。

已确认参数静默丢失数量为 0。

## C. 照片数据

已确认照片值不得被旧值覆盖。

历史补值拥有清晰标记。

低质量识别进入复核。

未知参数拥有完整追踪记录。

## D. 界面

正常机器查询页面中：

More on this screen = 0

Other values = 0

非真实 HMI 的额外参数列表 = 0

所有原始数据仍能够追溯。

## E. 数据完整性

每条照片观察结果必须拥有唯一处理去向：

- 已定位
- 已合并且存在来源引用
- 待复核
- 有明确理由排除

不得存在无记录的数据丢失。

## F. 真实照片验收

逐台机器报告：

| Machine | Pages | Verified | Cells | Wrong Position | Wrong Value | Missing | Pending |
|---------|-------|----------|-------|----------------|-------------|---------|---------|

没有真实照片或独立标注的页面必须标记：

NOT VERIFIED

不能标记为 PASS。

---

# 第二十二部分：最终交付报告

完成后必须使用中文提交以下报告：

1. 原始设计的主要问题。

2. 本次采用的新架构。

3. 实际修改的文件列表。

4. 新增的文件列表。

5. 每台机器的模板完成情况。

6. 每台机器的参数 ID 覆盖情况。

7. 每台机器的照片验证情况。

8. 重构前后的审计结果对比。

9. 所有自动化测试命令和结果。

10. 尚未匹配的参数。

11. 需要补拍的机器和页面。

12. SOC Skill 与 MES 的同步情况。

13. 对已有 SharePoint 数据的影响。

14. 数据迁移及回滚方案。

15. 尚未解决的问题和具体原因。

清楚区分：

IMPLEMENTED

TESTED

PHOTO VERIFIED

NOT VERIFIED

BLOCKED

不得将代码实现完成等同于生产环境验收完成。

---

# 最终执行指令

立即开始执行。

首先读取当前仓库代码和现有 SOC Skill。

建立审计基线。

确认当前代码与审计提交之间的差异。

随后实际实施重构。

优先完成 Batt1 的完整闭环，
然后将经过验证的架构推广到其他机器。

不要只停留在分析和规划阶段。

如果真实照片、外部 Skill 或生产环境暂时不可访问，
继续完成所有可以独立实施的代码、测试和适配工作。

只在确实需要用户提供外部资料或业务决策时提出问题。

未经授权，不得推送、部署或修改生产数据。

最终目标：

一个真实、固定、可靠、可以长期维护的数字化机器 HMI 系统。

工人负责拍照。

系统负责定位和还原。

用户打开 SOC 就能够看到与真实机器一致的设定画面。

每一个数据都有固定的位置。

每一个数据都有明确的来源。

每一个数据都可以验证。
