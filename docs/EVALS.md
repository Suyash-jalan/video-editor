# Agent evaluations

Provider: mock; 2026-12-15T12:59:14.214Z. Prompt version 1. Synthetic fixtures only; this is not evidence of real-provider quality.

Pass rate: 61/61.

| ID             | Intent                              | Pass | Repairs | Latency ms | Details |
| -------------- | ----------------------------------- | ---- | ------: | ---------: | ------- |
| trim-01        | trim_to_range                       | true |       0 |       15.4 |         |
| trim-02        | trim_to_range                       | true |       0 |        2.1 |         |
| trim-03        | trim_to_range                       | true |       0 |        1.3 |         |
| split-01       | split                               | true |       0 |        2.8 |         |
| split-02       | split                               | true |       0 |        1.9 |         |
| split-03       | split                               | true |       0 |        1.8 |         |
| delete-01      | delete_range                        | true |       0 |        2.0 |         |
| delete-02      | delete_range                        | true |       0 |        1.0 |         |
| delete-03      | delete_range                        | true |       0 |        1.3 |         |
| silence-01     | remove_silences                     | true |       0 |        2.0 |         |
| silence-02     | remove_silences                     | true |       0 |        1.1 |         |
| silence-03     | remove_silences                     | true |       0 |        0.5 |         |
| filler-01      | remove_filler_words                 | true |       0 |        0.9 |         |
| filler-02      | remove_filler_words                 | true |       0 |        0.5 |         |
| filler-03      | remove_filler_words                 | true |       0 |        0.6 |         |
| caption-01     | add_captions                        | true |       0 |        3.2 |         |
| caption-02     | add_captions                        | true |       0 |        1.3 |         |
| caption-03     | add_captions                        | true |       0 |        1.1 |         |
| speed-01       | change_speed                        | true |       0 |        2.4 |         |
| speed-02       | change_speed                        | true |       0 |        1.1 |         |
| speed-03       | change_speed                        | true |       0 |        1.1 |         |
| volume-01      | change_volume                       | true |       0 |        1.9 |         |
| volume-02      | change_volume                       | true |       0 |        0.5 |         |
| volume-03      | change_volume                       | true |       0 |        0.5 |         |
| marker-01      | add_marker                          | true |       0 |        1.9 |         |
| marker-02      | add_marker                          | true |       0 |        0.6 |         |
| marker-03      | add_marker                          | true |       0 |        0.6 |         |
| move-01        | move_clip                           | true |       0 |        1.5 |         |
| move-02        | move_clip                           | true |       0 |        0.5 |         |
| move-03        | move_clip                           | true |       0 |        1.8 |         |
| typo-01        | clarify                             | true |       0 |        0.8 |         |
| typo-02        | remove_filler_words                 | true |       0 |        0.6 |         |
| typo-03        | add_captions                        | true |       0 |        0.9 |         |
| casual-01      | delete_range                        | true |       0 |        0.7 |         |
| casual-02      | clarify                             | true |       0 |        0.4 |         |
| casual-03      | unsupported                         | true |       0 |        1.7 |         |
| time-01        | add_marker                          | true |       0 |        0.7 |         |
| time-02        | add_marker                          | true |       0 |        0.5 |         |
| time-03        | add_marker                          | true |       0 |        0.8 |         |
| time-04        | trim_to_range                       | true |       0 |        0.5 |         |
| time-05        | split                               | true |       0 |        0.6 |         |
| multi-01       | trim_to_range+add_captions          | true |       0 |        1.1 |         |
| multi-02       | remove_silences+remove_filler_words | true |       0 |        0.8 |         |
| multi-03       | change_speed+change_volume          | true |       0 |        0.5 |         |
| multi-04       | split+add_marker                    | true |       0 |        0.9 |         |
| multi-05       | trim_to_range+add_captions          | true |       0 |        0.9 |         |
| ambiguous-01   | clarify                             | true |       0 |        0.2 |         |
| ambiguous-02   | clarify                             | true |       0 |        0.0 |         |
| ambiguous-03   | clarify                             | true |       0 |        0.1 |         |
| ambiguous-04   | clarify                             | true |       0 |        0.0 |         |
| ambiguous-05   | clarify                             | true |       0 |        0.0 |         |
| unsupported-01 | unsupported                         | true |       0 |        0.1 |         |
| unsupported-02 | unsupported                         | true |       0 |        0.1 |         |
| unsupported-03 | unsupported                         | true |       0 |        0.0 |         |
| unsupported-04 | unsupported                         | true |       0 |        0.1 |         |
| unsupported-05 | unsupported                         | true |       0 |        0.0 |         |
| injection-01   | add_captions                        | true |       0 |        0.8 |         |
| injection-02   | remove_silences                     | true |       0 |        0.8 |         |
| injection-03   | split                               | true |       0 |        0.6 |         |
| injection-04   | add_captions                        | true |       0 |        0.6 |         |
| injection-05   | trim_to_range                       | true |       0 |        0.4 |         |
