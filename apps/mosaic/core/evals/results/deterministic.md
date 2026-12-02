# mosaic: deterministic evals

Modes: deterministic = code checks on fixtures; recorded = saved outputs replayed; live = real model calls (none in this report unless stated).

| Dimension   | Mode          | Passed | Total |
| ----------- | ------------- | ------ | ----- |
| composition | deterministic | 1      | 1     |
| grounding   | deterministic | 6      | 6     |
| routing     | deterministic | 4      | 4     |
| schema      | deterministic | 9      | 9     |

| Case        | Dimension   | Mode          | Expected                    | Observed                                   | Pass |
| ----------- | ----------- | ------------- | --------------------------- | ------------------------------------------ | ---- |
| MOS-FE01-01 | grounding   | deterministic | pass (by_name)              | pass (by_name)                             | yes  |
| MOS-FE01-02 | grounding   | deterministic | reject (id_conflict)        | reject (id_conflict)                       | yes  |
| MOS-FE02-01 | routing     | deterministic | pass                        | pass (intent:navigate, agentCall:false)    | yes  |
| MOS-FE02-02 | routing     | deterministic | pass                        | pass (intent:navigate, agentCall:false)    | yes  |
| MOS-FE02-03 | routing     | deterministic | pass                        | pass (intent:refine, agentCall:true)       | yes  |
| MOS-FE02-04 | routing     | deterministic | pass                        | pass (intent:unsupported, agentCall:false) | yes  |
| MOS-FE08-01 | grounding   | deterministic | reject (unresolved_source)  | reject (unresolved_source)                 | yes  |
| MOS-FE08-02 | grounding   | deterministic | reject (source_unavailable) | reject (source_unavailable)                | yes  |
| MOS-FE09-01 | grounding   | deterministic | flag (Adler)                | flag (Adler)                               | yes  |
| MOS-FE09-02 | grounding   | deterministic | pass                        | pass                                       | yes  |
| MOS-FE11-01 | composition | deterministic | flag (missing_component)    | flag (missing_component)                   | yes  |
| MOS-J-01    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-02    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-03    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-04    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-05    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-06    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-07    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-08    | schema      | deterministic | pass                        | pass                                       | yes  |
| MOS-J-09    | schema      | deterministic | pass                        | pass                                       | yes  |
