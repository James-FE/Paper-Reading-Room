# 本地实验复现助手

本目录只提供可复用的阶段计时与单卡显存测量。由本机 Codex 与研究者核查硬件、选择已有环境、审阅作者代码和数据、适配脚本并运行训练与评估。网站构建、运行及部署均不调用这里的代码。测量助手和[论文采集工具](../catalog/reproducibility/README.md) 互不导入。

沿用 `PAPER_TOOLKIT_HOME` 指定的仓库外绝对路径，未配置时用 `~/Paper-Toolkit`。在仓库根目录用 PowerShell 为本次实验准备工作目录和模块路径

```powershell
$root = if ($env:PAPER_TOOLKIT_HOME) { $env:PAPER_TOOLKIT_HOME } else { Join-Path $HOME 'Paper-Toolkit' }
$env:PYTHONPATH = (Resolve-Path scripts/local-experiments).Path + [IO.Path]::PathSeparator + $env:PYTHONPATH
$work = Join-Path $root 'experiments/example'
New-Item -ItemType Directory -Path $work -Force | Out-Null
Set-Location $work
```

在独立实验脚本中计时。助手只返回字典，不写文件或自动执行其他脚本。

```python
from stage_metrics import measure_stage

with measure_stage() as stats:
    result = evaluate()  # 使用已审核的本地评估函数
print(stats)
```

已有 PyTorch 且选用单卡时传入 `measure_stage(torch.cuda)`，它会同步当前设备并重置峰值计数。不要在同一设备上嵌套测量。allocated_MiB 和 reserved_MiB 仅反映分配器口径，最低显存需求仍需独立证据。CPU 计时不依赖 PyTorch。

把论文专用适配、补丁、代码版本、数据地址与摘要、参数、指标及精简日志留在 `experiments/<实验名>/`。共享数据可单独放在 datasets/。清理前核对重建材料与备份，确认无未保存改动后，仅移除本次可重新获取的源码副本、专用数据副本、检查点和临时输出。保留共享数据、环境和其他实验。

专项测试在仓库根目录运行 `python -B -m unittest discover -s scripts/local-experiments`。
