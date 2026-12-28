"""The wind rose shows how often the wind blew from each direction, not how strongly.

Run with WeeWX 5 and pytest installed: python -m pytest -q tests
"""
import sys
from pathlib import Path

import pytest
import weewx
import weewx.manager
import weewx.units

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from user import belchertown

SCHEMA = [("dateTime", "INTEGER NOT NULL PRIMARY KEY"), ("usUnits", "INTEGER NOT NULL"),
          ("interval", "INTEGER NOT NULL"), ("windSpeed", "REAL"), ("windDir", "REAL")]
START = 1700000000
SOUTH, WEST = 8, 12


@pytest.fixture
def rose(tmp_path):
    """Return a function that draws the rose of (windDir, windSpeed in mph) records."""
    generator = object.__new__(belchertown.HighchartsJsonGenerator)
    generator.skin_dict = {"Units": {"StringFormats": {"mile_per_hour": "%.0f"},
                                     "Labels": {"mile_per_hour": " mph"}}}
    generator.converter = weewx.units.Converter(weewx.units.USUnits)

    def draw(records):
        with weewx.manager.Manager.open_with_create(
                {"database_name": str(tmp_path / "weewx.sdb"), "driver": "weedb.sqlite"},
                schema=SCHEMA) as archive:
            archive.addRecord([
                {"dateTime": START + 300 * (i + 1), "usUnits": weewx.US, "interval": 5,
                 "windDir": direction, "windSpeed": speed}
                for i, (direction, speed) in enumerate(records)])
            series = generator.get_observation_data(
                "wx_binding", archive, "windRose", START, START + 300 * len(records),
                None, None, None, None, None, [], None, None, dict.fromkeys(range(7), ""), None, None)
        return [band["data"] for band in series]

    return draw


def test_every_record_counts_the_same(rose):
    # 30 records of a light south wind, 10 of a strong west wind
    bands = rose([(180, 2)] * 30 + [(270, 20)] * 10)
    assert bands[1][SOUTH] == 75
    assert bands[5][WEST] == 25
    assert sum(map(sum, bands)) == 100


def test_lightest_and_rarest_winds_are_shown(rose):
    bands = rose([(180, 0.4)] * 100 + [(180, 10)] * 299 + [(270, 30)])
    assert bands[0][SOUTH] == 25
    assert bands[6][WEST] == pytest.approx(0.25, abs=0.06)


def test_records_without_wind_have_no_direction(rose):
    bands = rose([(0, 0)] * 50 + [(None, 0)] * 50 + [(180, None)] * 50 + [(270, 5)] * 3)
    assert bands[2][WEST] == 100
    assert sum(map(sum, bands)) == 100


def test_no_wind_at_all(rose):
    assert sum(map(sum, rose([(None, 0), (0, 0)]))) == 0
