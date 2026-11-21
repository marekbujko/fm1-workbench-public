"""No-hardware regressions for the audio evidence used by fm1.silence()."""
import contextlib
import unittest
from unittest.mock import patch

import numpy as np
import fm1


class CaptureValidationTest(unittest.TestCase):
    def captured(self, samples):
        @contextlib.contextmanager
        def recording(**_):
            yield {'audio': samples}
        return patch.object(fm1, 'recording', recording)

    def test_absent_or_warmup_only_capture_is_an_error(self):
        for frames in (0, int(0.05 * fm1.SR), int(0.1 * fm1.SR)):
            with self.subTest(frames=frames), self.captured(np.zeros(frames)), patch.object(fm1.time, 'sleep'):
                with self.assertRaisesRegex(RuntimeError, 'no samples'):
                    fm1.level_db()

    def test_valid_audio_is_measured_after_warmup(self):
        warmup = np.ones(int(0.1 * fm1.SR))
        for amplitude, expected in ((0, -120), (0.01, -40)):
            samples = np.concatenate((warmup, np.full(int(0.2 * fm1.SR), amplitude)))
            with self.subTest(amplitude=amplitude), self.captured(samples), patch.object(fm1.time, 'sleep'):
                self.assertAlmostEqual(fm1.level_db(), expected, places=5)

    def test_silence_does_not_certify_a_failed_capture(self):
        class Port:
            def send(self, _):
                pass
        with self.captured(np.zeros(0)), patch.object(fm1.time, 'sleep'):
            with self.assertRaisesRegex(RuntimeError, 'no samples'):
                fm1.silence(Port())


if __name__ == '__main__':
    unittest.main()
