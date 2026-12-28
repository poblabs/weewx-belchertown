// Apache ECharts drawing for chart_library = echarts. belchertown-charts.js builds each chart's options the
// Highcharts way from graphs.conf; echarts_draw() turns those options into an ECharts chart.

var echarts_store = {};
var echarts_seen = {};
var echarts_offsets = {};
var echarts_dark_on = null;

// Chart titles are links, in the page's link color as with Highcharts
function echarts_link_color() {
    var a = document.createElement("a");
    a.href = "#";
    a.style.display = "none";
    document.body.appendChild(a);
    var color = getComputedStyle(a).color;
    a.remove();
    return color;
}

function echarts_theme() {
    var dark = document.body.classList.contains("dark");
    return {
        dark: dark,
        background: dark ? "#2a2a2b" : "#ffffff",
        title: echarts_link_color(),
        text: dark ? "#e0e0e3" : "#666666",
        grid: dark ? "#707073" : "#e6e6e6",
        grid_soft: dark ? "rgba(112,112,115,0.55)" : "#ececec",
        axis: dark ? "#707073" : "#555555",
        pane: dark ? "#505053" : "#e6e6e6",
        tooltip: dark ? "rgba(48,48,50,0.92)" : "rgba(247,247,247,0.92)",
        tooltip_text: dark ? "#e0e0e3" : "#333333",
        font: getComputedStyle(document.body).fontFamily
    };
}

// ECharts has no time zone setting: times are shifted so its UTC clock reads the station's local time
function echarts_offset(ts) {
    var hour = Math.floor(ts / 3600000);
    if (echarts_offsets[hour] === undefined) echarts_offsets[hour] = tzAdjustedMoment(ts / 1000).utcOffset() * 60000;
    return echarts_offsets[hour];
}

function echarts_local(ts) {
    return ts + echarts_offset(ts);
}

function echarts_plain(html) {
    if (html == null) return "";
    return new DOMParser().parseFromString(String(html), "text/html").body.textContent.trim();
}

function echarts_num(value) {
    if (value === undefined || value === null || value === "" || value === "undefined") return null;
    var n = parseFloat(value);
    return isNaN(n) ? null : n;
}

function echarts_true(value) {
    return value === true || String(value).toLowerCase() === "true";
}

// The same labels Highcharts gave the time axis: the time of day, the date at midnight, the month on the 1st of long spans
function echarts_time_label(span) {
    return function(value) {
        var t = dayjs.utc(value);
        if (t.hour() === 0 && t.minute() === 0) {
            if (span > 62 * 86400000 && t.date() === 1) return t.format("MMM YY");
            return t.format("D MMM");
        }
        return t.format("LT");
    };
}

function echarts_point(point, i) {
    if (Array.isArray(point)) return {x: point[0], y: point[1]};
    if (point !== null && typeof point === "object") return {x: point.x !== undefined ? point.x : i, y: point.y};
    return {x: i, y: point};
}

function echarts_value_text(y, meta) {
    return highcharts_tooltip_factory(y, meta.obsType, true, meta.rounding, meta.mirrored, meta.numberFormat);
}

// A tickInterval sized for one unit (0.01 inHg) is hundreds of ticks in another (hPa); Highcharts thins them out,
// so step up the configured interval (x2, x5, x10...) until about eight ticks fit and no two labels read the same
function echarts_tick_interval(interval, low, high, rounding) {
    if (!interval || !isFinite(low) || !isFinite(high)) return interval;
    var finest = rounding !== undefined && rounding !== null && rounding >= 0 ? Math.pow(10, -rounding) : 0;
    var factors = [1, 2, 5], out = interval;
    for (var n = 0; n < 30 && ((high - low) / out > 8 || out < finest - 1e-9); n++) {
        out = interval * factors[(n + 1) % 3] * Math.pow(10, Math.floor((n + 1) / 3));
    }
    return parseFloat(out.toPrecision(12));
}

// The skin's temperature colors as value bands, for coloring a temperature line by its value
function echarts_temperature_pieces(unit, low, high) {
    var pieces = [], step = 0.5, start = Math.floor(low) - 1, end = Math.ceil(high) + 1;
    for (var v = start; v < end; v += step) {
        var color = get_outTemp_color(unit, v + step / 2, true), last = pieces[pieces.length - 1];
        if (last && last.color === color) last.lt = v + step;
        else pieces.push({gte: v, lt: v + step, color: color});
    }
    // Open ends only with a closed piece between them: ECharts draws no line from open ends alone
    if (pieces.length > 2) {
        delete pieces[0].gte;
        delete pieces[pieces.length - 1].lt;
    }
    return pieces;
}

function echarts_is_temperature(s) {
    return (s.observation_type || s.obsType) === "outTemp" && !s.color && !s.zones && !(s.temperature_colors !== undefined && !echarts_true(s.temperature_colors));
}

function echarts_motion_ok() {
    return !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function echarts_dot(color) {
    return "<span style='color:" + color + "'>●</span> ";
}

function echarts_tooltip_base(theme) {
    return {
        backgroundColor: theme.tooltip,
        borderColor: theme.grid,
        textStyle: {color: theme.tooltip_text, fontSize: 13},
        confine: true
    };
}

function echarts_axis_label(labels, theme) {
    var out = {color: theme.text, fontSize: 12};
    if (!labels) return out;
    if (labels.formatter) {
        var formatter = labels.formatter;
        out.formatter = function(value) {
            var text = formatter.call({value: value});
            return text === undefined || text === null ? "" : echarts_plain(text);
        };
    } else if (labels.format) {
        var decimals = /\{value:\.(\d+)f\}/.exec(labels.format);
        if (decimals) out.formatter = function(value) { return wx_number_format(value, parseInt(decimals[1], 10)); };
    }
    if (labels.enabled === false) out.show = false;
    return out;
}

function echarts_title(hc, theme) {
    var titles = [{
        text: echarts_plain(hc.title && hc.title.text),
        subtext: echarts_plain(hc.subtitle && hc.subtitle.text),
        link: "#" + hc.chart.renderTo,
        target: "self",
        left: "center",
        top: 4,
        textStyle: {color: theme.title, fontSize: 18, fontWeight: "normal", fontFamily: theme.font},
        subtextStyle: {color: theme.text, fontSize: 13}
    }];
    var credits = hc.credits || {};
    if (credits.text) {
        var pos = credits.position || {};
        var credit = {text: credits.text, link: credits.href || "", target: "blank", bottom: 2, textStyle: {color: "#999999", fontSize: 11, fontWeight: "normal"}};
        if (pos.align === "left") credit.left = echarts_num(pos.x) || 10;
        else if (pos.align === "center") credit.left = "center";
        else credit.right = 10;
        titles.push(credit);
    }
    return titles;
}

function echarts_toolbox(hc, zoom, theme) {
    var feature = {};
    if (hc.exporting && hc.exporting.enabled) feature.saveAsImage = {name: hc.chart.renderTo};
    return Object.keys(feature).length ? {right: 10, top: 2, itemSize: 13, iconStyle: {borderColor: theme.text}, feature: feature} : undefined;
}

function echarts_legend(hc, theme, extra) {
    return Object.assign({
        show: !!(hc.legend && hc.legend.enabled),
        bottom: hc.credits && hc.credits.text ? 18 : 2,
        textStyle: {color: theme.text, fontSize: 12, fontWeight: theme.dark ? "bold" : "normal"},
        itemWidth: 22,
        itemHeight: 10,
        selected: {}
    }, extra || {});
}

function echarts_line_style(dash) {
    if (!dash) return "solid";
    dash = String(dash).toLowerCase();
    return dash.indexOf("dot") >= 0 && dash.indexOf("dash") < 0 ? "dotted" : dash === "solid" ? "solid" : "dashed";
}

// Line, spline, area, column and scatter charts on a time or category axis
function echarts_cartesian(hc, info, theme) {
    var categories = hc.xAxis && hc.xAxis.categories && hc.xAxis.categories.length ? hc.xAxis.categories : null;
    var y_axes = Array.isArray(hc.yAxis) ? hc.yAxis : [hc.yAxis || {}];
    var plot_options = hc.plotOptions || {};
    var connect_nulls = plot_options.series && echarts_true(plot_options.series.connectNulls);
    var legend = echarts_legend(hc, theme);
    var metas = [], series = [], extents = y_axes.map(function() { return {min: Infinity, max: -Infinity, bars: false}; });
    var x_min = Infinity, x_max = -Infinity, visual_maps = [], color_counter = 0, peaks = [];

    hc.series.forEach(function(s, i) {
        var type = s.type || hc.chart.type || "line";
        var color = s.color || hc.colors[color_counter++ % hc.colors.length];
        var axis = Math.min(parseInt(s.yAxis, 10) || 0, y_axes.length - 1);
        var gap = plot_options[type] && echarts_num(plot_options[type].gapSize);
        var marker = s.marker || {}, base_marker = (plot_options[type] && plot_options[type].marker) || {};
        var radius = echarts_num(marker.radius) || echarts_num(base_marker.radius) || 2;
        var markers = type === "scatter" || (marker.enabled !== undefined ? echarts_true(marker.enabled) : base_marker.enabled === true);
        var line_width = s.lineWidth !== undefined ? echarts_num(s.lineWidth) : 2;
        var data = [], last_x = null, hi = null, lo = null;

        (s.data || []).forEach(function(point, n) {
            var p = echarts_point(point, n), y = p.y === undefined ? null : p.y;
            if (categories) {
                data.push(y);
            } else {
                if (gap && last_x !== null && p.x - last_x > gap) data.push([echarts_local(last_x + 1), null, last_x + 1]);
                data.push([echarts_local(p.x), y, p.x]);
                last_x = p.x;
                if (p.x < x_min) x_min = p.x;
                if (p.x > x_max) x_max = p.x;
            }
            if (y !== null && !isNaN(y)) {
                if (s.rounding !== undefined && s.rounding !== null && s.rounding >= 0) extents[axis].rounding = Math.max(extents[axis].rounding || 0, s.rounding);
                extents[axis].min = Math.min(extents[axis].min, y);
                extents[axis].max = Math.max(extents[axis].max, y);
                if (!categories) {
                    if (!hi || y > hi.y) hi = {x: p.x, y: y};
                    if (!lo || y < lo.y) lo = {x: p.x, y: y};
                }
            }
        });

        var out = {
            name: s.name,
            data: data,
            yAxisIndex: axis,
            z: 2 + (echarts_num(s.zIndex) || 0),
            itemStyle: {color: color},
            connectNulls: connect_nulls,
            emphasis: {focus: "series", blurScope: "coordinateSystem", scale: 1.6},
            blur: {lineStyle: {opacity: 0.2}, itemStyle: {opacity: 0.2}, areaStyle: {opacity: 0.1}}
        };
        if (type === "column" || type === "bar") {
            out.type = "bar";
            out.barMaxWidth = 40;
            out.barCategoryGap = "40%";
            out.itemStyle.borderRadius = [4, 4, 0, 0];
            extents[axis].bars = true;
        } else if (type === "scatter") {
            out.type = "scatter";
            out.symbol = "circle";
            out.symbolSize = radius * 2;
        } else {
            out.type = "line";
            out.smooth = type === "spline" || type === "areaspline";
            out.symbol = "circle";
            out.showSymbol = markers;
            out.symbolSize = radius * 2;
            out.lineStyle = {width: line_width === null ? 2 : line_width, type: echarts_line_style(s.dashStyle)};
            if (line_width === 0) out.lineStyle.opacity = 0;
            if (type === "area" || type === "areaspline") {
                out.areaStyle = {opacity: echarts_num(s.fillOpacity) || 0.75, origin: "start"};
            }
            if (s.step) out.step = {left: "start", center: "middle", right: "end"}[s.step] || "start";
        }
        if (s.stacking) out.stack = "stack" + axis;
        if (s.visible !== undefined && !echarts_true(s.visible)) legend.selected[s.name] = false;
        var temperature = out.type === "line" && line_width !== 0 && echarts_is_temperature(s) && hi;
        if (temperature) {
            visual_maps.push({type: "piecewise", show: false, seriesIndex: i, dimension: 1, pieces: echarts_temperature_pieces(s.unit, lo.y, hi.y)});
        }
        var obs = s.observation_type || s.obsType;
        if (hi && out.type === "line" && line_width !== 0 && (obs === "outTemp" || /gust/i.test(obs))) {
            peaks.push({series: out, hi: hi, lo: obs === "outTemp" ? lo : null, temperature: temperature, unit: s.unit});
        }
        if (Array.isArray(s.zones) && s.zones.length) {
            var pieces = [], low = null;
            s.zones.forEach(function(zone) {
                var piece = {color: zone.color || color}, value = echarts_num(zone.value);
                if (low !== null) piece.gte = low;
                if (value !== null) piece.lt = value;
                pieces.push(piece);
                low = value;
            });
            visual_maps.push({type: "piecewise", show: false, seriesIndex: i, dimension: 1, pieces: pieces});
        }
        series.push(out);
        metas.push({obsType: s.unit === "degree_compass" ? "windDir" : s.observation_type || s.obsType, rounding: s.rounding, mirrored: s.mirrored_value, numberFormat: s.numberFormat || "", color: color, name: s.name,
                    temperature: temperature ? s.unit : null});
    });

    var y_out = y_axes.map(function(a, n) {
        var ext = extents[n];
        var axis = {
            type: "value",
            scale: !ext.bars,
            position: a.opposite ? "right" : "left",
            name: echarts_plain(a.title && a.title.text),
            nameLocation: "middle",
            nameGap: 45,
            nameTextStyle: {color: theme.text, fontSize: 13},
            axisLabel: echarts_axis_label(a.labels, theme),
            axisLine: {show: false},
            splitLine: {show: n === 0, lineStyle: {color: theme.grid_soft, type: "dashed"}},
            minorTick: {show: !!a.minorTicks},
            alignTicks: false
        };
        var min = echarts_num(a.min), max = echarts_num(a.max);
        var soft_min = echarts_num(a.softMin), soft_max = echarts_num(a.softMax);
        if (min === null && soft_min !== null && ext.min > soft_min) min = soft_min;
        if (max === null && soft_max !== null && ext.max < soft_max) max = soft_max;
        if (a.minRange && (min !== null ? min : ext.min) + a.minRange > ext.max && max === null) max = (min !== null ? min : ext.min) + a.minRange;
        if (min === null && max === null && isFinite(ext.min) && !ext.bars) {
            var mid = (ext.min + ext.max) / 2, d = mid ? Math.pow(10, Math.floor(Math.log10(Math.abs(mid))) - 2) : 1;
            if (ext.max - ext.min < d) {
                min = Math.floor((mid - d) / d) * d;
                max = Math.ceil((mid + d) / d) * d;
                if (ext.min >= 0 && min < 0) min = 0;
            }
        }
        if (min !== null) axis.min = min;
        if (max !== null) axis.max = max;
        var interval = echarts_tick_interval(echarts_num(a.tickInterval), min !== null ? min : ext.min, max !== null ? max : ext.max, ext.rounding);
        if (interval) axis.interval = interval;
        axis.alignTicks = n > 0 && min === null && max === null && !interval;
        return axis;
    });

    var x_axis = categories ? {
        type: "category",
        data: categories,
        axisLabel: {color: theme.text, fontSize: 12},
        axisLine: {onZero: false, lineStyle: {color: theme.axis}},
        axisTick: {alignWithLabel: true}
    } : {
        type: "time",
        // A series with no readings yet (a new station) leaves no range to pin the axis to
        min: isFinite(x_min) ? echarts_local(x_min) : undefined,
        max: isFinite(x_max) ? echarts_local(x_max) : undefined,
        axisLabel: {color: theme.text, fontSize: 12, hideOverlap: true, formatter: echarts_time_label(x_max - x_min)},
        axisLine: {onZero: false, lineStyle: {color: theme.axis}},
        splitLine: {show: false},
        minInterval: 900000,
        axisPointer: {label: {show: true, backgroundColor: theme.axis, color: "#ffffff", fontSize: 12, padding: [3, 6],
            formatter: function(p) { return dayjs.utc(p.value).format(x_max - x_min > 2 * 86400000 ? "D MMM LT" : "LT"); }}}
    };

    var tooltip = Object.assign(echarts_tooltip_base(theme), {
        trigger: "axis",
        axisPointer: {type: "line", lineStyle: {color: theme.axis}},
        formatter: function(params) {
            params = params.filter(function(p) { return metas[p.seriesIndex]; });
            if (!params.length) return "";
            var head = categories ? params[0].name : tzAdjustedMoment(params[0].value[2] / 1000).format(info.tooltip_date_format);
            var lines = params.map(function(p) {
                var y = categories ? p.value : p.value[1];
                if (y === null || y === undefined || y === "-" || (typeof y === "number" && isNaN(y))) return null;
                var meta = metas[p.seriesIndex];
                return echarts_dot(meta.temperature ? get_outTemp_color(meta.temperature, y, true) : meta.color) + meta.name + ": " + echarts_value_text(y, meta);
            }).filter(function(line) { return line !== null; });
            return [head].concat(lines).join("<br>");
        }
    });

    var span = x_max - x_min, short_span = !categories && span > 0 && span <= 36 * 3600000;
    // Today's high and low (and the top gust) on day-long charts
    if (short_span) {
        peaks.forEach(function(peak) {
            var pill = function(pt, below) {
                var meta = metas[series.indexOf(peak.series)];
                var color = peak.temperature ? get_outTemp_color(peak.unit, pt.y, true) : meta.color;
                return {pill: below ? "low" : "high", coord: [echarts_local(pt.x), pt.y], value: pt.y, symbol: "circle", symbolSize: 7, itemStyle: {color: color, borderColor: theme.background, borderWidth: 2},
                        label: {show: true, position: below ? "bottom" : "top", distance: 6, formatter: echarts_value_text(pt.y, meta) + "  " + tzAdjustedMoment(pt.x / 1000).format("LT"),
                                backgroundColor: theme.tooltip, borderColor: color, borderWidth: 1, borderRadius: 10, padding: [3, 8], color: theme.tooltip_text, fontSize: 11}};
            };
            var points = [pill(peak.hi, false)];
            if (peak.lo && peak.lo.x !== peak.hi.x) points.push(pill(peak.lo, true));
            peak.series.markPoint = {silent: true, animation: false, data: points};
        });
    }
    // Night shading (daylight_shading), carried over from Highcharts' xAxis.plotBands
    var bands = (hc.xAxis && !Array.isArray(hc.xAxis) && hc.xAxis.plotBands) || [];
    if (!categories && !hc.daylight && bands.length && series.length) {
        series[0].markArea = {silent: true, animation: false, data: bands.map(function(b) {
            return [{xAxis: echarts_local(b.from), itemStyle: {color: b.color}}, {xAxis: echarts_local(b.to)}];
        })};
    }
    // Daylight (daylight_shading on a day chart): a full-height area that rises through dawn and falls through dusk
    var daylight = !categories && hc.daylight && series.length;
    if (daylight) {
        y_out.push({type: "value", show: false, min: 0, max: 1});
        series.push({type: "line", silent: true, yAxisIndex: y_axes.length, showSymbol: false, lineStyle: {width: 0}, z: 0, animation: false,
                     areaStyle: {color: hc.daylight.color, opacity: 1}, tooltip: {show: false},
                     data: hc.daylight.data.map(function(d) { return [echarts_local(d[0]), d[1]]; })});
    }
    // A "now" line on charts that run past the present, such as today since midnight
    var now = Date.now(), last_data = -Infinity;
    series.forEach(function(sr) { sr.data.forEach(function(d) { if (d && d[1] !== null && d[2] > last_data) last_data = d[2]; }); });
    if (short_span && series.length && now > x_min && now < x_max - 600000 && now - last_data < 3600000) {
        series[0].markLine = {silent: true, symbol: "none", animation: false, data: [{xAxis: echarts_local(now)}],
            lineStyle: {color: theme.title, type: "dashed", width: 1, opacity: 0.8},
            label: {show: true, position: "end", formatter: labels.graphs_now !== "graphs_now" ? labels.graphs_now : "Now", color: theme.title, fontSize: 11},
            blur: {lineStyle: {opacity: 0.8}, label: {opacity: 1}}};
    }
    // An overview strip under charts that cover months, to slide through them
    var bottom = (legend.show ? 32 : 10) + (hc.credits && hc.credits.text ? 16 : 0);
    var data_zoom = !categories && span > 60 * 86400000 ? echarts_strip(theme, bottom) : undefined;
    if (data_zoom) bottom += 34;
    var zoom = !categories;
    if (zoom) data_zoom = (data_zoom || []).concat(echarts_inside_zoom());
    var subtitle = hc.subtitle && hc.subtitle.text;
    return {
        option: {
            title: echarts_title(hc, theme),
            legend: legend,
            tooltip: tooltip,
            toolbox: echarts_toolbox(hc, zoom, theme),
            grid: {left: 15, right: 15, top: subtitle ? 70 : 50, bottom: bottom, outerBoundsMode: "same", outerBoundsContain: "all"},
            dataZoom: data_zoom,
            xAxis: x_axis,
            yAxis: y_out,
            visualMap: visual_maps.length ? visual_maps : undefined,
            series: series
        },
        zoom: zoom
    };
}

// Zoom without buttons: pinch on a touch screen; on a computer echarts_drag_zoom handles dragging across the chart
function echarts_inside_zoom() {
    return [{type: "inside", xAxisIndex: 0, filterMode: "none", zoomOnMouseWheel: false, moveOnMouseMove: false, moveOnMouseWheel: false, preventDefaultMouseMove: false}];
}

// An overview strip under a chart that covers months, to slide through them
function echarts_strip(theme, bottom) {
    return [{type: "slider", xAxisIndex: 0, filterMode: "none", height: 22, bottom: bottom, showDetail: false, brushSelect: false,
             borderColor: theme.grid, fillerColor: echarts.color.modifyAlpha(theme.title, 0.12), backgroundColor: "transparent",
             handleStyle: {color: theme.background, borderColor: theme.axis}, moveHandleSize: 0,
             dataBackground: {lineStyle: {color: theme.axis, opacity: 0.6}, areaStyle: {color: theme.grid, opacity: 0.6}},
             selectedDataBackground: {lineStyle: {color: theme.title}, areaStyle: {color: theme.title, opacity: 0.15}},
             textStyle: {color: theme.text}}];
}

// Wind rose: stacked bars around a compass
function echarts_windrose(hc, info, theme) {
    var categories = (hc.xAxis.categories || []).slice(0, 16);
    var legend = echarts_legend(hc, theme, {orient: "vertical", right: 0, top: "middle", bottom: undefined, icon: "circle", itemWidth: 10});
    var series = hc.series.map(function(s, i) {
        return {
            type: "bar",
            coordinateSystem: "polar",
            stack: "rose",
            name: s.name,
            data: (s.data || []).slice(0, 16),
            itemStyle: {color: s.color || hc.colors[i % hc.colors.length]},
            barCategoryGap: "0%",
            emphasis: {focus: "none"}
        };
    });
    return {
        option: {
            title: echarts_title(hc, theme),
            legend: legend,
            tooltip: Object.assign(echarts_tooltip_base(theme), {
                trigger: "axis",
                axisPointer: {type: "shadow"},
                formatter: function(params) {
                    return [params.length ? params[0].name : ""].concat(params.map(function(p) {
                        return echarts_dot(p.color) + p.seriesName + ": " + wx_number_format(p.value, -1) + "%";
                    })).join("<br>");
                }
            }),
            toolbox: echarts_toolbox(hc, false, theme),
            polar: {radius: "72%", center: [legend.show ? "42%" : "50%", "55%"]},
            angleAxis: {
                type: "category",
                data: categories,
                startAngle: 90 + 180 / Math.max(categories.length, 1),
                axisLabel: {color: theme.text, fontSize: 12},
                axisLine: {lineStyle: {color: theme.axis}},
                axisTick: {show: false},
                splitLine: {show: true, lineStyle: {color: theme.grid}}
            },
            radiusAxis: {min: 0, axisLabel: {show: false}, axisLine: {show: false}, axisTick: {show: false}, splitLine: {show: false}},
            series: series
        }
    };
}

// A range (low to high) drawn as one band, or as a column per point, on a time axis or around a circle
function echarts_range_series(rows, polar, mode, zones, color, y_min, y_max, opacity) {
    var dims = polar ? ["angle", "low", "high", "average"] : ["x", "low", "high", "average"];
    return {
        type: "custom",
        coordinateSystem: polar ? "polar" : "cartesian2d",
        dimensions: dims,
        encode: polar ? {angle: 0, radius: [1, 2], tooltip: [1, 2, 3]} : {x: 0, y: [1, 2], tooltip: [1, 2, 3]},
        data: rows.map(function(r) { return [r.x, r.low, r.high, r.average]; }),
        clip: true,
        renderItem: function(params, api) {
            var at = function(x, y) { return polar ? api.coord([y, x]) : api.coord([x, y]); };
            var fill = function() {
                if (!zones) return color;
                var stops = [], span = y_max - y_min || 1, prev = 0;
                zones.forEach(function(zone, n) {
                    var value = zone.value === undefined ? y_max : Math.min(Math.max(zone.value, y_min), y_max);
                    var pos = (value - y_min) / span;
                    if (pos < prev) return;
                    stops.push({offset: prev, color: zone.color}, {offset: pos, color: zone.color});
                    prev = pos;
                });
                if (prev < 1 && zones.length) stops.push({offset: prev, color: zones[zones.length - 1].color}, {offset: 1, color: zones[zones.length - 1].color});
                if (polar) {
                    var c = params.coordSys, outer = Math.hypot(at(rows[0].x, y_max)[0] - c.cx, at(rows[0].x, y_max)[1] - c.cy) || 1;
                    var inner = Math.hypot(at(rows[0].x, y_min)[0] - c.cx, at(rows[0].x, y_min)[1] - c.cy);
                    return {type: "radial", x: c.cx, y: c.cy, r: outer, global: true, colorStops: stops.map(function(s) { return {offset: (inner + s.offset * (outer - inner)) / outer, color: s.color}; })};
                }
                var bottom = at(rows[0].x, y_min)[1], top = at(rows[0].x, y_max)[1];
                return {type: "linear", x: 0, y: bottom, x2: 0, y2: top, global: true, colorStops: stops};
            };
            if (mode === "band") {
                if (params.dataIndex !== 0) return null;
                var shapes = [], run = [];
                var flush = function() {
                    if (run.length > 1) {
                        var points = run.map(function(r) { return at(r.x, r.high); }).concat(run.slice().reverse().map(function(r) { return at(r.x, r.low); }));
                        shapes.push({type: "polygon", shape: {points: points}, style: {fill: fill(), opacity: opacity}});
                    }
                    run = [];
                };
                rows.forEach(function(r) {
                    if (r.low === null || r.high === null || r.low === undefined || r.high === undefined) flush();
                    else run.push(r);
                });
                flush();
                return {type: "group", children: shapes};
            }
            var row = rows[params.dataIndex];
            if (row.low === null || row.high === null) return null;
            if (polar) {
                var c = params.coordSys, lo = at(row.x, row.low), hi = at(row.x, row.high);
                var angle = Math.atan2(hi[1] - c.cy, hi[0] - c.cx);
                var half = Math.PI / Math.max(rows.length, 1) * 0.8;
                return {type: "sector", shape: {cx: c.cx, cy: c.cy, r0: Math.hypot(lo[0] - c.cx, lo[1] - c.cy), r: Math.hypot(hi[0] - c.cx, hi[1] - c.cy), startAngle: angle - half, endAngle: angle + half, clockwise: true}, style: {fill: row.color || color}};
            }
            var p_low = at(row.x, row.low), p_high = at(row.x, row.high);
            var width = Math.max(api.size([rows.length > 1 ? (rows[rows.length - 1].x - rows[0].x) / (rows.length - 1) : 86400000, 0])[0] * 0.7, 1);
            return {type: "rect", shape: {x: p_low[0] - width / 2, y: p_high[1], width: width, height: Math.max(p_low[1] - p_high[1], 1)}, style: {fill: row.color || color}};
        }
    };
}

// Hays chart (wind speed range around the day) and weather range (daily low/high/average)
function echarts_range(hc, info, theme) {
    var s = hc.series[0], hays = s.obsType === "haysChart", polar = !!hc.chart.polar;
    var rows = (s.data || []).map(function(p) { return {x: echarts_local(p.x), x_raw: p.x, low: p.low, high: p.high, average: p.average, color: p.color}; });
    var mode = hays || hc.chart.type === "arearange" ? "band" : "columns";
    var zones = hc.plotOptions && hc.plotOptions.series && hc.plotOptions.series.zones;
    var y = hc.yAxis || {};
    var lows = rows.map(function(r) { return r.low; }).filter(function(v) { return v !== null && v !== undefined; });
    var highs = rows.map(function(r) { return r.high; }).filter(function(v) { return v !== null && v !== undefined; });
    var y_min = echarts_num(y.min) !== null ? echarts_num(y.min) : Math.min.apply(null, lows);
    var y_max = echarts_num(y.max) !== null ? echarts_num(y.max) : Math.max(Math.max.apply(null, highs), echarts_num(y.softMax) || -Infinity);
    if (!isFinite(y_min) || !isFinite(y_max)) y_min = y_max = undefined;
    var interval = echarts_tick_interval(echarts_num(y.tickInterval), y_min, y_max, s.rounding);
    if (interval && y_min !== undefined) {
        y_min = Math.floor(y_min / interval) * interval;
        y_max = Math.ceil(y_max / interval) * interval;
    }
    var x_min = rows.length ? rows[0].x : undefined, x_max = rows.length ? rows[rows.length - 1].x : undefined;
    var color = s.color || hc.colors[0];
    var meta = {obsType: hays ? "haysChart" : "weatherRange", rounding: s.rounding, mirrored: s.mirrored_value, numberFormat: s.numberFormat || ""};
    var series = echarts_range_series(rows, polar, mode, mode === "band" && !hays ? zones : null, color, y_min, y_max, hays ? 1 : 0.75);
    var value_axis = {
        type: "value",
        min: y_min,
        max: y_max,
        interval: interval || undefined,
        name: polar ? undefined : echarts_plain(y.title && y.title.text),
        nameLocation: "middle",
        nameGap: 45,
        nameTextStyle: {color: theme.text, fontSize: 13},
        axisLabel: {color: theme.text, fontSize: 12, showMinLabel: !hays},
        axisLine: {show: false},
        splitLine: {lineStyle: {color: theme.grid}}
    };
    var time_axis = {
        type: polar && hays ? "value" : "time",
        min: x_min,
        max: x_max,
        interval: hays ? 2 * 3600000 : undefined,
        axisLabel: {color: theme.text, fontSize: 12, hideOverlap: true, formatter: echarts_time_label(x_max - x_min)},
        axisLine: {onZero: false, lineStyle: {color: theme.axis}},
        splitLine: {show: polar, lineStyle: {color: theme.grid}}
    };
    var tooltip = Object.assign(echarts_tooltip_base(theme), {
        trigger: "axis",
        axisPointer: {type: "line", lineStyle: {color: theme.axis}},
        formatter: function(params) {
            if (!params.length) return "";
            var row = rows[params[0].dataIndex];
            if (!row || row.low === null || row.high === null) return "";
            var dot = function(v) { return echarts_dot(hays ? color : get_outTemp_color(s.obsUnit, v, true)); };
            var lines = ["<strong>" + tzAdjustedMoment(row.x_raw / 1000).format(info.tooltip_date_format) + "</strong>",
                         dot(row.high) + labels.highest_temperature + ": " + echarts_value_text(row.high, meta),
                         dot(row.low) + labels.lowest_temperature + ": " + echarts_value_text(row.low, meta)];
            if (!hays) lines.push(dot(row.average) + labels.average_temperature + ": " + echarts_value_text(row.average, meta));
            return lines.join("<br>");
        }
    });
    var option = {
        title: echarts_title(hc, theme),
        legend: {show: false},
        tooltip: tooltip,
        toolbox: echarts_toolbox(hc, !polar, theme),
        series: [series]
    };
    // The highest high and lowest low of the span, on the weather range drawn on a time axis
    if (!hays && !polar && highs.length) {
        var top = null, bottom = null;
        rows.forEach(function(r) {
            if (r.high !== null && r.high !== undefined && (!top || r.high > top.high)) top = r;
            if (r.low !== null && r.low !== undefined && (!bottom || r.low < bottom.low)) bottom = r;
        });
        var pill = function(r, value, below) {
            var c = get_outTemp_color(s.obsUnit, value, true);
            return {pill: below ? "low" : "high", value: [r.x, value], symbol: "circle", symbolSize: 7, itemStyle: {color: c, borderColor: theme.background, borderWidth: 2},
                    label: {show: true, position: below ? "right" : "top", distance: 6, formatter: echarts_value_text(value, meta) + "  " + tzAdjustedMoment(r.x_raw / 1000).format("ll"),
                            backgroundColor: theme.tooltip, borderColor: c, borderWidth: 1, borderRadius: 10, padding: [3, 8], color: theme.tooltip_text, fontSize: 11}};
        };
        option.series.push({type: "scatter", silent: true, tooltip: {show: false}, z: 10, animation: false, data: [pill(top, top.high, false), pill(bottom, bottom.low, true)]});
    }
    if (polar) {
        option.polar = {radius: "75%", center: ["50%", "55%"]};
        option.angleAxis = Object.assign(time_axis, {startAngle: 90, clockwise: true});
        option.radiusAxis = value_axis;
        option.angleAxis.axisPointer = {show: true};
    } else {
        var bottom = hc.credits && hc.credits.text ? 26 : 10;
        option.dataZoom = echarts_inside_zoom();
        if (x_max - x_min > 60 * 86400000) {
            option.dataZoom = echarts_strip(theme, bottom).concat(option.dataZoom);
            bottom += 34;
            // The strip previews the first line it finds; the ranges are custom drawing, so it gets an invisible line of averages
            option.series.push({type: "line", data: rows.map(function(r) { return [r.x, r.average !== undefined && r.average !== null ? r.average : r.high]; }),
                                showSymbol: false, silent: true, lineStyle: {opacity: 0}, tooltip: {show: false}, z: 0});
        }
        option.grid = {left: 15, right: 15, top: 50, bottom: bottom, outerBoundsMode: "same", outerBoundsContain: "all"};
        option.xAxis = time_axis;
        option.yAxis = value_axis;
    }
    return {option: option, zoom: !polar};
}

// Gauge and air quality: the latest value on a ring
function echarts_gauge(hc, info, theme) {
    var s = hc.series[0], point = s.data[1] || {}, labels_opt = (hc.plotOptions.solidgauge || {}).dataLabels || {};
    var y = Array.isArray(hc.yAxis) ? hc.yAxis[0] : hc.yAxis || {};
    var format = labels_opt.format || "{y}";
    var value = point.y;
    var text = format.replace(/\{y(?::\.(\d+|#)f)?\}/g, function(all, decimals) {
        if (decimals === undefined) return value;
        return wx_number_format(value, decimals === "#" ? -1 : parseInt(decimals, 10));
    });
    var parts = text.split(/<br\s*\/?>/i).map(echarts_plain);
    var size = /font-size:\s*(\d+)px/.exec(text.split(/<br\s*\/?>/i)[1] || "");
    var color = point.color || s.color || hc.colors[0];
    // rounded = 1 in graphs.conf arrives on the series; the AQI gauge sets it in plotOptions
    var rounded = !!(s.rounded || (hc.plotOptions.solidgauge || {}).rounded);
    return {
        option: {
            title: echarts_title(hc, theme),
            series: [{
                type: "gauge",
                startAngle: 230,
                endAngle: -50,
                min: echarts_num(y.min) || 0,
                max: echarts_num(y.max) || 100,
                radius: "88%",
                center: ["50%", "58%"],
                progress: {show: true, width: 70, roundCap: rounded, itemStyle: {color: color}},
                axisLine: {roundCap: rounded, lineStyle: {width: 70, color: [[1, theme.pane]]}},
                pointer: {show: false},
                axisTick: {show: false},
                splitLine: {show: false},
                axisLabel: {show: false},
                anchor: {show: false},
                title: {show: false},
                detail: {
                    valueAnimation: false,
                    offsetCenter: [0, 0],
                    formatter: function() { return "{v|" + parts[0] + "}" + (parts[1] ? "\n{l|" + parts[1] + "}" : ""); },
                    rich: {
                        v: {fontSize: 50, fontWeight: "bold", color: theme.text, lineHeight: 56},
                        l: {fontSize: size ? parseInt(size[1], 10) : 14, fontWeight: "bold", color: theme.text, lineHeight: 24}
                    }
                },
                data: [{value: value}]
            }]
        }
    };
}

// A legend that wraps on a narrow chart needs room under the axis, and a polar chart's outer labels need room inside it
function echarts_fit(option, width, height) {
    var legend = option.legend;
    // The same margins on every chart, so plot areas line up down the page whatever their axis labels
    if (option.grid) {
        var side = width < 500 ? 58 : 72;
        option.grid.left = side;
        option.grid.right = side;
        option.grid.outerBoundsMode = "none";
        if (option.xAxis) option.grid.bottom += 24;
        [].concat(option.yAxis || []).forEach(function(a) { if (a.nameGap) a.nameGap = side - 18; });
    }
    if (legend && legend.show && legend.orient !== "vertical" && option.grid) {
        var names = (option.series || []).map(function(s) { return s.name || ""; });
        var row = 0, rows = 1;
        names.forEach(function(name) {
            var item = name.length * 7 + 45;
            if (row + item > width - 20 && row > 0) { rows++; row = 0; }
            row += item;
        });
        option.grid.bottom += (rows - 1) * 20;
        (option.dataZoom || []).forEach(function(z) { if (z.type === "slider") z.bottom += (rows - 1) * 20; });
    }
    var gauge = option.series && option.series[0] && option.series[0].type === "gauge" ? option.series[0] : null;
    if (gauge) {
        var ring = Math.min(width, height - 40) / 2 * 0.88 * 0.4;
        gauge.progress.width = ring;
        gauge.axisLine.lineStyle.width = ring;
    }
    if (option.polar) {
        var narrow = width < 500;
        if (narrow && legend && legend.orient === "vertical") {
            Object.assign(legend, {orient: "horizontal", right: undefined, top: undefined, left: "center", bottom: option.title.length > 1 ? 20 : 2});
            option.polar.center = ["50%", "46%"];
        }
        var room = legend && legend.show && !narrow && legend.orient === "vertical" ? 130 : 0;
        var radius = Math.min((width - room) / 2 - 62, (height - (narrow && legend && legend.show ? 130 : 70)) / 2 - 30);
        option.polar.radius = Math.max(radius, 40);
        if (option.radiusAxis && option.radiusAxis.interval && radius < 150) {
            option.radiusAxis.interval *= 2;
            option.radiusAxis.axisLabel.showMaxLabel = false;
        }
    }
}

function echarts_build(hc, info, width, height) {
    var theme = echarts_theme(), built;
    // A chart written by hand has no colors of its own; Highcharts would use its default list
    if (!hc.colors || !hc.colors.length) hc.colors = ["#7cb5ec", "#b2df8a", "#f7a35c", "#8c6bb1", "#dd3497", "#e4d354", "#268bd2", "#f45b5b", "#6a3d9a", "#33a02c"];
    var first = hc.series && hc.series[0] || {};
    if (hc.chart.type === "solidgauge") built = echarts_gauge(hc, info, theme);
    else if (String(hc.chart.className || "").indexOf("highcharts-windRose") >= 0) built = echarts_windrose(hc, info, theme);
    else if (first.obsType === "haysChart" || first.obsType === "weatherRange") built = echarts_range(hc, info, theme);
    else built = echarts_cartesian(hc, info, theme);
    echarts_fit(built.option, width || 600, height || 400);
    built.option.backgroundColor = theme.background;
    built.option.textStyle = {fontFamily: theme.font};
    built.option.animation = false;
    built.option.useUTC = true;
    built.option.aria = {enabled: true};
    return built;
}

function echarts_draw(hc, info, redraw) {
    var el = document.getElementById(hc.chart.renderTo);
    if (!el) return null;
    var old = echarts.getInstanceByDom(el);
    if (old) old.dispose();
    // A fixed height unless graphs.conf gave the card one, or a chart in a grid row grows to its neighbor's height
    var card = el.parentElement;
    if (!(card && card.style.height) || el.clientHeight < 100) el.style.height = "400px";
    echarts_dark_on = document.body.classList.contains("dark");
    var chart = echarts.init(el);
    var built = echarts_build(hc, info || {}, el.clientWidth, el.clientHeight);
    if (!echarts_seen[el.id] && !redraw && echarts_motion_ok()) {
        built.option.animation = true;
        built.option.animationDuration = 700;
        built.option.animationEasing = "cubicOut";
        built.option.animationDurationUpdate = 0;
    }
    chart.setOption(built.option);
    echarts_fit_labels(chart, built.option);
    echarts_fit_pills(chart, built.option);
    if (built.zoom) {
        echarts_reset_zoom(chart, echarts_theme());
        echarts_drag_zoom(el);
    }
    if (!echarts_store[el.id] && window.ResizeObserver) new ResizeObserver(function() { echarts_resize(el.id); }).observe(el);
    echarts_store[el.id] = {hc: hc, info: info || {}, width: el.clientWidth, zoom: !!built.zoom};
    echarts_seen[el.id] = true;
    return chart;
}

// Wide tick labels (30.500 on a narrow chart) would run into the axis name and push it off the edge:
// measure the labels ECharts chose and widen that side of this chart only, so the rest keep the shared margins
function echarts_fit_labels(chart, option) {
    if (!option.grid || !option.yAxis) return;
    var ctx = echarts_fit_labels.ctx || (echarts_fit_labels.ctx = document.createElement("canvas").getContext("2d"));
    ctx.font = "12px " + ((option.textStyle && option.textStyle.fontFamily) || "sans-serif");
    var grid = {}, axes = [], changed = false;
    [].concat(option.yAxis).forEach(function(a, i) {
        var widest = 0;
        try {
            chart.getModel().getComponent("yAxis", i).axis.getViewLabels().forEach(function(label) {
                widest = Math.max(widest, ctx.measureText(String(label.formattedLabel)).width);
            });
        } catch (e) {
            axes.push({});
            return;
        }
        var side = a.position === "right" ? "right" : "left";
        var gap = Math.ceil(widest + 17);
        if (a.name && a.nameGap && gap > a.nameGap + 2) {
            axes.push({nameGap: gap});
            grid[side] = Math.max(grid[side] || 0, gap + 18);
            changed = true;
        } else if (!a.name && widest + 12 > option.grid[side] + 2) {
            axes.push({});
            grid[side] = Math.max(grid[side] || 0, Math.ceil(widest + 12));
            changed = true;
        } else {
            axes.push({});
        }
    });
    if (changed) chart.setOption({grid: grid, yAxis: axes});
}

// A high/low bubble at the top of the plot sits on the axis numbers: move it under its point, a low one at the bottom above it,
// and one at either end in from the edge
function echarts_fit_pills(chart, option) {
    var rect;
    try { rect = chart.getModel().getComponent("grid", 0).coordinateSystem.getRect(); } catch (e) { return; }
    var ctx = echarts_fit_labels.ctx || (echarts_fit_labels.ctx = document.createElement("canvas").getContext("2d"));
    var changed = false;
    var update = (option.series || []).map(function(s, i) {
        var items = s.markPoint ? s.markPoint.data : (s.type === "scatter" ? s.data : null);
        if (!items || !items.some(function(d) { return d && d.pill; })) return {};
        items.forEach(function(d) {
            if (!d || !d.pill || !d.label) return;
            var px = chart.convertToPixel({seriesIndex: i}, d.coord || d.value);
            if (!px) return;
            ctx.font = "11px sans-serif";
            var half = ctx.measureText(String(d.label.formatter)).width / 2 + 10;
            var room = 34;
            if (d.pill === "high" && px[1] - rect.y < room) { d.label.position = "bottom"; changed = true; }
            if (d.pill === "low" && rect.y + rect.height - px[1] < room) { d.label.position = "top"; changed = true; }
            if (d.label.position === "top" || d.label.position === "bottom") {
                if (px[0] - half < rect.x) { d.label.align = "left"; d.label.offset = [-10, 0]; changed = true; }
                else if (px[0] + half > rect.x + rect.width) { d.label.align = "right"; d.label.offset = [10, 0]; changed = true; }
            }
        });
        return s.markPoint ? {markPoint: {data: items}} : {data: items};
    });
    if (changed) chart.setOption({series: update});
}

// Legends and polar charts are laid out for a width, so a real width change draws the chart again
function echarts_resize(id) {
    var el = document.getElementById(id), entry = echarts_store[id], chart = el && echarts.getInstanceByDom(el);
    if (!chart || !entry) return;
    if (Math.abs(el.clientWidth - entry.width) > 40) echarts_draw(entry.hc, entry.info, true);
    else chart.resize();
}

// Zoom with the mouse: drag across a chart to zoom into that stretch of time, or click to zoom in around that spot.
// Set up once per chart element; redraws replace the chart, so it is looked up on each event.
function echarts_drag_zoom(el) {
    if (el.wx_zoom) return;
    el.wx_zoom = true;
    var start = null, box = null, box_zr = null, pending = null;
    var chart = function() { return echarts.getInstanceByDom(el); };
    var plot = function(c) {
        try { return c.getModel().getComponent("grid", 0).coordinateSystem.getRect(); } catch (e) { return null; }
    };
    var local = function(e) {
        var r = el.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
    };
    // The Reset zoom button sits inside the plot; a press on it is the button's, not a zoom
    var on_button = function(c, p) {
        var hit = false;
        c.getZr().storage.getDisplayList().forEach(function(d) {
            if (d.invisible || (d.name !== "wx-reset-zoom" && !(d.parent && d.parent.name === "wx-reset-zoom"))) return;
            var b = d.getBoundingRect().clone();
            if (d.transform) b.applyTransform(d.transform);
            if (p[0] >= b.x - 10 && p[0] <= b.x + b.width + 10 && p[1] >= b.y - 6 && p[1] <= b.y + b.height + 6) hit = true;
        });
        return hit;
    };
    var clear = function() {
        if (box && box_zr) box_zr.remove(box);
        box = box_zr = null;
    };
    el.addEventListener("pointerdown", function(e) {
        var c = chart();
        if (!c || e.pointerType === "touch" || e.button !== 0 || !(echarts_store[el.id] || {}).zoom) return;
        var p = local(e);
        if (!c.containPixel({gridIndex: 0}, p) || on_button(c, p)) return;
        start = p[0];
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
        e.preventDefault();
    });
    el.addEventListener("pointermove", function(e) {
        var c = chart();
        if (start === null || !c) return;
        var r = plot(c), x = local(e)[0];
        if (r) x = Math.max(r.x, Math.min(x, r.x + r.width));
        if (Math.abs(x - start) < 8 && !box) return;
        if (!box) {
            var theme = echarts_theme();
            box = new echarts.graphic.Rect({z: 1000, silent: true, style: {fill: echarts.color.modifyAlpha(theme.title, 0.12), stroke: echarts.color.modifyAlpha(theme.title, 0.5)}});
            box_zr = c.getZr();
            box_zr.add(box);
        }
        box.setShape({x: Math.min(start, x), y: r ? r.y : 0, width: Math.abs(x - start), height: r ? r.height : el.clientHeight});
    });
    el.addEventListener("pointerup", function(e) {
        var c = chart();
        if (start === null || !c) return;
        var from = start, r = plot(c), to = local(e)[0];
        if (r) to = Math.max(r.x, Math.min(to, r.x + r.width));
        start = null;
        clear();
        var value = function(x) { return c.convertFromPixel({xAxisIndex: 0}, x); };
        if (Math.abs(to - from) >= 8) {
            c.dispatchAction({type: "dataZoom", startValue: value(Math.min(from, to)), endValue: value(Math.max(from, to))});
        } else if (r) {
            // A click shows a third of what's on screen now, centered where it was clicked. It waits a moment
            // so that a double click can reset instead.
            var left = value(r.x), right = value(r.x + r.width), span = (right - left) / 3, center = value(from);
            if (span < 1800000) return;
            var b = Math.min(right, Math.max(left, center - span / 2) + span);
            clearTimeout(pending);
            pending = setTimeout(function() {
                var now = chart();
                if (now) now.dispatchAction({type: "dataZoom", startValue: b - span, endValue: b});
            }, 260);
        }
    });
    el.addEventListener("dblclick", function() {
        clearTimeout(pending);
        var c = chart();
        if (c && (echarts_store[el.id] || {}).zoom) c.dispatchAction({type: "dataZoom", start: 0, end: 100});
    });
    el.addEventListener("pointercancel", function() { start = null; clear(); });
}

// "Reset zoom" shows only while a chart is zoomed in; a double click resets too
function echarts_reset_zoom(chart, theme) {
    var text = (config.highcharts_lang || {}).resetZoom || "Reset zoom";
    var reset = function() { chart.dispatchAction({type: "dataZoom", start: 0, end: 100}); };
    var show = function(visible) {
        chart.setOption({graphic: [{id: "wx-reset-zoom", name: "wx-reset-zoom", type: "text", right: 18, top: 44, z: 100, invisible: !visible, silent: !visible, cursor: "pointer",
            style: {text: text, fill: theme.tooltip_text, backgroundColor: theme.tooltip, borderColor: theme.grid, borderWidth: 1, borderRadius: 4, padding: [5, 9], fontSize: 12},
            onclick: reset}]});
    };
    show(false);
    chart.on("datazoom", function() {
        var zooms = chart.getOption().dataZoom || [];
        show(zooms.some(function(z) { return z.start > 0.01 || z.end < 99.99; }));
    });
}

function echarts_reflow() {
    Object.keys(echarts_store).forEach(echarts_resize);
}

function echarts_destroy() {
    Object.keys(echarts_store).forEach(function(id) {
        var el = document.getElementById(id), chart = el && echarts.getInstanceByDom(el);
        if (chart) chart.dispose();
    });
    echarts_store = {};
}

// The skin's light/dark switch recolors Highcharts with CSS; ECharts draws its own colors, so draw again
document.addEventListener("wx-theme", function() {
    var dark = document.body.classList.contains("dark");
    if (dark === echarts_dark_on) return;
    Object.keys(echarts_store).forEach(function(id) {
        var entry = echarts_store[id];
        if (document.getElementById(id)) echarts_draw(entry.hc, entry.info, true);
    });
});
