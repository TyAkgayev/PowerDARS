import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, Image, Modal, TextInput, useWindowDimensions,
  PanResponder, Animated, Easing,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { ICONS } from '../config/icons';
import IconView from '../components/IconView';
import { usePlaidLink } from '../hooks/usePlaidLink';
import { getDuePayment } from '../utils/categoryFields';

// ─── Colors ────────────────────────────────────────────────────────────────
const C = {
  primary: '#4361EE',
  primaryLight: '#EEF2FF',
  bg: '#F0F4FF',
  card: '#FFFFFF',
  text: '#1F2937',
  muted: '#6B7280',
  faint: '#9CA3AF',
  border: '#E5E7EB',
  bills: '#EF4444',
  income: '#22C55E',
  reminder: '#F59E0B',
  personal: '#A855F7',
  other: '#3B82F6',
};

const CAT_COLOR = {
  bills: C.bills,
  income: C.income,
  reminder: C.reminder,
  personal: C.personal,
  wireless: '#0EA5E9',
  other: C.other,
};

const DAYS_SHORT = ['S','M','T','W','T','F','S'];
const DAYS_FULL  = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
const MONTHS = ['January','February','March','April','May','June',
  'July','August','September','October','November','December'];

// ─── Helpers ────────────────────────────────────────────────────────────────
function pad(n) { return String(n).padStart(2,'0'); }
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  const due = new Date(dateStr + 'T00:00:00');
  return Math.round((due - today) / 86400000);
}
function fmtCurrency(val) {
  if (val === undefined || val === null || val === '') return '—';
  const n = parseFloat(val);
  if (isNaN(n)) return String(val);
  const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `-$${abs}` : `$${abs}`;
}

function Sparkline({ data = [], color = '#4361EE', width = 90, height = 36 }) {
  const nums = (data || []).map(Number).filter(n => !isNaN(n));
  if (nums.length < 2) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<line x1="0" y1="${height/2}" x2="${width}" y2="${height/2}" stroke="${color}" stroke-width="2" stroke-opacity="0.35"/>` +
      `</svg>`;
    return <Image source={{ uri: 'data:image/svg+xml;base64,' + btoa(svg) }} style={{ width, height }} />;
  }
  const min = Math.min(...nums), max = Math.max(...nums);
  const range = max - min || 1;
  const p = 4;
  const pts = nums.map((v, i) => {
    const x = (i / (nums.length - 1)) * (width - p*2) + p;
    const y = height - p - ((v - min) / range) * (height - p*2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`;
  return <Image source={{ uri: 'data:image/svg+xml;base64,' + btoa(svg) }} style={{ width, height }} />;
}

// ─── ExpenseChip (projected expenses — delete only) ──────────────────────────
function ExpenseChip({ entry, eidx, dateStr, onDelete }) {
  const delRef = useRef(null);
  const onDeleteRef = useRef(onDelete);
  onDeleteRef.current = onDelete;

  useEffect(() => {
    const del = delRef.current;
    if (!del) return;
    const fn = (e) => { e.stopPropagation(); onDeleteRef.current(dateStr, eidx); };
    del.addEventListener('click', fn);
    return () => del.removeEventListener('click', fn);
  }, []);

  const eAmt = parseFloat(entry.amount) || 0;
  if (eAmt <= 0) return null;
  return (
    <View style={[cal.chip, { backgroundColor: '#FEE2E2', flexDirection: 'row', alignItems: 'center' }]}>
      <Text style={[cal.chipName, { color: C.bills, flex: 1 }]} numberOfLines={1}>💸 {entry.name || 'Expense'}</Text>
      <Text style={[cal.chipAmt, { color: C.bills }]}>-${eAmt.toLocaleString('en-US', { maximumFractionDigits: 0 })}</Text>
      <View ref={delRef} style={{ paddingLeft: 6, paddingVertical: 4, cursor: 'pointer' }}>
        <Text style={{ fontSize: 10, color: C.bills, opacity: 0.6 }}>✕</Text>
      </View>
    </View>
  );
}

// ─── BillChip (DARS/account expenses — left-click to defer) ──────────────────
function BillChip({ ev, dateStr, insuf, onDefer }) {
  const chipRef = useRef(null);
  const onDeferRef = useRef(onDefer);
  onDeferRef.current = onDefer;

  useEffect(() => {
    const el = chipRef.current;
    if (!el) return;
    const fn = () => onDeferRef.current({ entry: ev, dateStr, isBillEvent: true });
    el.addEventListener('click', fn);
    return () => el.removeEventListener('click', fn);
  }, []);

  const textCol = insuf ? C.bills : (CAT_COLOR[ev.category] || C.other);
  const bg = insuf ? '#FEE2E2' : '#FEF9C3';
  const sign = ev.category === 'income' ? '+' : '-';
  return (
    <View ref={chipRef} style={[cal.chip, { backgroundColor: bg, cursor: 'pointer' }, insuf && cal.chipInsuf]}>
      {insuf && <Text style={cal.warnTxt}>⚠ </Text>}
      <Text style={[cal.chipName, { color: textCol }]} numberOfLines={1}>{ev.name}</Text>
      <Text style={[cal.chipAmt, { color: textCol }]}>{sign}${Math.abs(ev.amount).toFixed(0)}</Text>
    </View>
  );
}

// ─── Draggable bill chip (Bills checklist → calendar) ─────────────────────────
// Mirrors the money/expense/loan bag drag mechanism above, but one instance
// per unscheduled bill so each can be dropped on its own chosen day.
// A bill-list row that can be dragged onto a calendar day to assign it a due
// date (used for account bills that haven't been scheduled yet). On mobile,
// dragging isn't available, so it falls back to a tap-to-open-modal row.
function DraggableBillRow({ cellsRef, onHoverChange, onDrop, onTapSchedule, isMobile, style, children }) {
  const anim = useRef(new Animated.ValueXY()).current;
  const [dragging, setDragging] = useState(false);
  const hoverRef = useRef(null);

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      anim.setValue({ x: 0, y: 0 });
      setDragging(true);
    },
    onPanResponderMove: (e, gs) => {
      anim.x.setValue(gs.dx);
      anim.y.setValue(gs.dy);
      const x = e.nativeEvent.clientX ?? gs.moveX;
      const y = e.nativeEvent.clientY ?? gs.moveY;
      let found = null;
      if (x != null && y != null && typeof document !== 'undefined') {
        const el = document.getElementById('powerdars-cal-grid');
        if (el) {
          const r = el.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            const col = Math.min(6, Math.floor((x - r.left) / (r.width / 7)));
            const row = Math.min(5, Math.floor((y - r.top) / (r.height / 6)));
            const cell = cellsRef.current[row * 7 + col];
            if (cell?.cur && cell?.str) found = cell.str;
          }
        }
      }
      if (found !== hoverRef.current) {
        hoverRef.current = found;
        onHoverChange(found);
      }
    },
    onPanResponderRelease: () => {
      const dateStr = hoverRef.current;
      if (dateStr) {
        const n = new Date(); n.setHours(0, 0, 0, 0);
        if (new Date(dateStr + 'T00:00:00') >= n) onDrop(dateStr);
      }
      hoverRef.current = null;
      onHoverChange(null);
      Animated.spring(anim, { toValue: { x: 0, y: 0 }, useNativeDriver: false, tension: 40, friction: 7 }).start();
      setDragging(false);
    },
    onPanResponderTerminate: () => {
      hoverRef.current = null;
      onHoverChange(null);
      Animated.spring(anim, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      setDragging(false);
    },
  })).current;

  if (isMobile) {
    return (
      <TouchableOpacity style={[style, mbt.billRowUnscheduled]} onPress={onTapSchedule} activeOpacity={0.7}>
        {children}
      </TouchableOpacity>
    );
  }

  return (
    <Animated.View
      style={[style, mbt.billRowUnscheduled, dragging && mbt.billRowDragging, { transform: anim.getTranslateTransform() }]}
      {...responder.panHandlers}
    >
      {children}
    </Animated.View>
  );
}

// ─── Calendar ────────────────────────────────────────────────────────────────
function CalendarView({ bills, timeSensitiveAlerts = [], courtTickets = [], accounts, darsHistory, isMobile, projectedIncome, saveProjectedIncome, projectedExpenses, saveProjectedExpenses, deferredItems, saveDeferredItems, cellsRef, billDragOverStr, yr, mo, setYr, setMo }) {
  const today = new Date();
  const [incomeModal, setIncomeModal] = useState(null);
  const [incomeInput, setIncomeInput] = useState('');
  const [incomeSource, setIncomeSource] = useState('');

  // ── Drag-to-add-income refs ──────────────────────────────────────────────
  const dragAnim = useRef(new Animated.ValueXY()).current;
  const [isDragging, setIsDragging] = useState(false);
  const gridRef = useRef(null);
  const gridAbsPos = useRef(null);
  const projIncomeRef = useRef({});
  const hoverCellRef = useRef(null);
  const [dragOverStr, setDragOverStr] = useState(null);

  // ── Expense bag refs ─────────────────────────────────────────────────────
  const expenseDragAnim = useRef(new Animated.ValueXY()).current;
  const [isExpenseDragging, setIsExpenseDragging] = useState(false);
  const expenseHoverCellRef = useRef(null);
  const projExpenseRef = useRef({});
  const [expenseDragOverStr, setExpenseDragOverStr] = useState(null);
  const [expenseModal, setExpenseModal] = useState(null);
  const [expenseInput, setExpenseInput] = useState('');
  const [expenseName, setExpenseName] = useState('');

  // ── Loan bag refs ────────────────────────────────────────────────────────
  const loanDragAnim = useRef(new Animated.ValueXY()).current;
  const [isLoanDragging, setIsLoanDragging] = useState(false);
  const loanHoverCellRef = useRef(null);
  const [loanDragOverStr, setLoanDragOverStr] = useState(null);
  const [loanModal, setLoanModal] = useState(null);
  const [loanAmount, setLoanAmount] = useState('');
  const [loanDesc, setLoanDesc] = useState('');
  const [loanRepayDate, setLoanRepayDate] = useState('');

  // ── Defer system ─────────────────────────────────────────────────────────
  const [deferModal, setDeferModal] = useState(null);
  const [deferDate, setDeferDate] = useState('');
  const [deferIndefinite, setDeferIndefinite] = useState(false);

  useEffect(() => { projIncomeRef.current = projectedIncome; }, [projectedIncome]);
  useEffect(() => { projExpenseRef.current = projectedExpenses || {}; }, [projectedExpenses]);

  const onGridLayout = useCallback(() => {
    gridRef.current?.measure((fx, fy, width, height, px, py) => {
      gridAbsPos.current = { x: px, y: py, width, height };
    });
  }, []);

  const bagResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      dragAnim.setValue({ x: 0, y: 0 });
      setIsDragging(true);
      gridRef.current?.measure((fx, fy, width, height, px, py) => {
        gridAbsPos.current = { x: px, y: py, width, height };
      });
    },
    onPanResponderMove: (e, gs) => {
      dragAnim.x.setValue(gs.dx);
      dragAnim.y.setValue(gs.dy);
      // Track which cell the bag is over so release can just read the ref
      const x = e.nativeEvent.clientX ?? gs.moveX;
      const y = e.nativeEvent.clientY ?? gs.moveY;
      let found = null;
      if (x != null && y != null && typeof document !== 'undefined') {
        const el = document.getElementById('powerdars-cal-grid');
        if (el) {
          const r = el.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            const col = Math.min(6, Math.floor((x - r.left) / (r.width / 7)));
            const row = Math.min(5, Math.floor((y - r.top) / (r.height / 6)));
            const cell = cellsRef.current[row * 7 + col];
            if (cell?.cur && cell?.str) found = cell.str;
          }
        }
      }
      if (found !== hoverCellRef.current) {
        hoverCellRef.current = found;
        setDragOverStr(found);
      }
    },
    onPanResponderRelease: () => {
      const dateStr = hoverCellRef.current;
      if (dateStr) {
        const n = new Date(); n.setHours(0, 0, 0, 0);
        if (new Date(dateStr + 'T00:00:00') >= n) {
          setIncomeInput('');
          setIncomeSource('');
          setIncomeModal(dateStr);
        }
      }
      hoverCellRef.current = null;
      setDragOverStr(null);
      Animated.spring(dragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false, tension: 40, friction: 7 }).start();
      setIsDragging(false);
    },
    onPanResponderTerminate: () => {
      hoverCellRef.current = null;
      setDragOverStr(null);
      Animated.spring(dragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      setIsDragging(false);
    },
  })).current;

  const expenseBagResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      expenseDragAnim.setValue({ x: 0, y: 0 });
      setIsExpenseDragging(true);
    },
    onPanResponderMove: (e, gs) => {
      expenseDragAnim.x.setValue(gs.dx);
      expenseDragAnim.y.setValue(gs.dy);
      const x = e.nativeEvent.clientX ?? gs.moveX;
      const y = e.nativeEvent.clientY ?? gs.moveY;
      let found = null;
      if (x != null && y != null && typeof document !== 'undefined') {
        const el = document.getElementById('powerdars-cal-grid');
        if (el) {
          const r = el.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            const col = Math.min(6, Math.floor((x - r.left) / (r.width / 7)));
            const row = Math.min(5, Math.floor((y - r.top) / (r.height / 6)));
            const cell = cellsRef.current[row * 7 + col];
            if (cell?.cur && cell?.str) found = cell.str;
          }
        }
      }
      if (found !== expenseHoverCellRef.current) {
        expenseHoverCellRef.current = found;
        setExpenseDragOverStr(found);
      }
    },
    onPanResponderRelease: () => {
      const dateStr = expenseHoverCellRef.current;
      if (dateStr) {
        const n = new Date(); n.setHours(0, 0, 0, 0);
        if (new Date(dateStr + 'T00:00:00') >= n) {
          setExpenseInput('');
          setExpenseName('');
          setExpenseModal(dateStr);
        }
      }
      expenseHoverCellRef.current = null;
      setExpenseDragOverStr(null);
      Animated.spring(expenseDragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false, tension: 40, friction: 7 }).start();
      setIsExpenseDragging(false);
    },
    onPanResponderTerminate: () => {
      expenseHoverCellRef.current = null;
      setExpenseDragOverStr(null);
      Animated.spring(expenseDragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      setIsExpenseDragging(false);
    },
  })).current;

  const loanBagResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      loanDragAnim.setValue({ x: 0, y: 0 });
      setIsLoanDragging(true);
    },
    onPanResponderMove: (e, gs) => {
      loanDragAnim.x.setValue(gs.dx);
      loanDragAnim.y.setValue(gs.dy);
      const x = e.nativeEvent.clientX ?? gs.moveX;
      const y = e.nativeEvent.clientY ?? gs.moveY;
      let found = null;
      if (x != null && y != null && typeof document !== 'undefined') {
        const el = document.getElementById('powerdars-cal-grid');
        if (el) {
          const r = el.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            const col = Math.min(6, Math.floor((x - r.left) / (r.width / 7)));
            const row = Math.min(5, Math.floor((y - r.top) / (r.height / 6)));
            const cell = cellsRef.current[row * 7 + col];
            if (cell?.cur && cell?.str) found = cell.str;
          }
        }
      }
      if (found !== loanHoverCellRef.current) {
        loanHoverCellRef.current = found;
        setLoanDragOverStr(found);
      }
    },
    onPanResponderRelease: () => {
      const dateStr = loanHoverCellRef.current;
      if (dateStr) {
        const n = new Date(); n.setHours(0, 0, 0, 0);
        if (new Date(dateStr + 'T00:00:00') >= n) {
          setLoanAmount('');
          setLoanDesc('');
          setLoanRepayDate('');
          setLoanModal(dateStr);
        }
      }
      loanHoverCellRef.current = null;
      setLoanDragOverStr(null);
      Animated.spring(loanDragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false, tension: 40, friction: 7 }).start();
      setIsLoanDragging(false);
    },
    onPanResponderTerminate: () => {
      loanHoverCellRef.current = null;
      setLoanDragOverStr(null);
      Animated.spring(loanDragAnim, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      setIsLoanDragging(false);
    },
  })).current;

  const daysInMonth = new Date(yr, mo + 1, 0).getDate();
  const firstDay    = new Date(yr, mo, 1).getDay();
  const prevDays    = new Date(yr, mo, 0).getDate();

  const cells = [];
  for (let i = firstDay - 1; i >= 0; i--) cells.push({ day: prevDays - i, cur: false, str: null });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, cur: true, str: `${yr}-${pad(mo+1)}-${pad(d)}` });
  while (cells.length < 42) cells.push({ day: cells.length - firstDay - daysInMonth + 1, cur: false, str: null });
  cellsRef.current = cells;

  const billsByDate = useMemo(() => {
    const map = {};
    bills.forEach(b => {
      if (!b.dueDate) return;
      if (!map[b.dueDate]) map[b.dueDate] = [];
      map[b.dueDate].push(b);
    });
    return map;
  }, [bills]);

  const alertsByDate = useMemo(() => {
    const map = {};
    (timeSensitiveAlerts || []).forEach(alert => {
      if (!alert.deadline || !/^\d{4}-\d{2}-\d{2}$/.test(alert.deadline)) return;
      if (!map[alert.deadline]) map[alert.deadline] = [];
      map[alert.deadline].push(alert);
    });
    return map;
  }, [timeSensitiveAlerts]);

  const courtEventsByDate = useMemo(() => {
    const map = {};
    (courtTickets || []).forEach(ticket => {
      if (!ticket.hearingDate || !/^\d{4}-\d{2}-\d{2}$/.test(ticket.hearingDate)) return;
      if (!map[ticket.hearingDate]) map[ticket.hearingDate] = [];
      map[ticket.hearingDate].push(ticket);
    });
    return map;
  }, [courtTickets]);

  // ── Suppressed bill event keys (deferred bills) ───────────────────────────
  const suppressedBillKeys = useMemo(() => {
    const set = new Set();
    (deferredItems || []).forEach(item => {
      if (item.isBillEvent && item.eventId && item.originalDate) {
        set.add(`${item.eventId}-${item.originalDate}`);
      }
    });
    return set;
  }, [deferredItems]);

  // ── Financial projection ──────────────────────────────────────────────────
  const projection = useMemo(() => {
    const bankAccts = (accounts || []).filter(a => BANK_TYPES.includes(a.type));
    const startBalance = bankAccts.reduce((sum, acc) => {
      const pf = acc.fields?.[0];
      if (!pf) return sum;
      const val = parseFloat(getLatestValue(darsHistory || {}, acc.id, pf.id));
      return isNaN(val) ? sum : sum + val;
    }, 0);
    if (bankAccts.length === 0) return {};

    const now = new Date(); now.setHours(0, 0, 0, 0);
    const moEnd = new Date(yr, mo + 1, 0); moEnd.setHours(0, 0, 0, 0);
    if (moEnd < now) return {}; // past month — no projection

    // Walk day-by-day from today through end of viewed month so income/bills
    // from intermediate months are included in the running balance.
    let balance = startBalance;
    const result = {};
    const iterDate = new Date(now);
    while (iterDate <= moEnd) {
      const y = iterDate.getFullYear();
      const m = iterDate.getMonth();
      const d = iterDate.getDate();
      const dateStr = `${y}-${pad(m + 1)}-${pad(d)}`;

      const incEntry = projectedIncome[dateStr];
      const incDayTotal = Array.isArray(incEntry)
        ? incEntry.reduce((s, e) => s + (parseFloat(e.amount ?? e) || 0), 0)
        : incEntry ? (parseFloat(incEntry.amount ?? incEntry) || 0) : 0;
      balance += incDayTotal;

      const expEntry = (projectedExpenses || {})[dateStr];
      const expDayTotal = Array.isArray(expEntry)
        ? expEntry.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0)
        : expEntry ? (parseFloat(expEntry.amount) || 0) : 0;
      balance -= expDayTotal;

      const events = billsByDate[dateStr] || [];
      const insufficient = new Set();
      for (const ev of events) {
        const amt = Math.abs(parseFloat(ev.amount) || 0);
        if (ev.category === 'income') { balance += amt; }
        else { if (balance < amt) insufficient.add(ev.id); balance -= amt; }
      }

      if (y === yr && m === mo) result[dateStr] = { balance, insufficient };
      iterDate.setDate(iterDate.getDate() + 1);
    }
    return result;
  }, [accounts, darsHistory, billsByDate, projectedIncome, projectedExpenses, yr, mo]);

  const goBack = () => { if (mo === 0) { setMo(11); setYr(y => y-1); } else setMo(m => m-1); };
  const goFwd  = () => { if (mo === 11) { setMo(0); setYr(y => y+1); } else setMo(m => m+1); };

  const dayHeaders = isMobile ? DAYS_SHORT : DAYS_FULL;

  const now = new Date(); now.setHours(0, 0, 0, 0);

  const closeIncomeModal = () => { setIncomeModal(null); setIncomeInput(''); setIncomeSource(''); };

  const handleAddIncome = () => {
    const amt = parseFloat(incomeInput);
    if (!isNaN(amt) && amt > 0) {
      const newIncome = { ...projIncomeRef.current };
      const raw = newIncome[incomeModal];
      const existing = Array.isArray(raw) ? raw
        : raw ? [{ amount: parseFloat(raw.amount ?? raw) || 0, source: raw.source || '' }]
        : [];
      newIncome[incomeModal] = [...existing, { amount: amt, source: incomeSource.trim() }];
      saveProjectedIncome(newIncome);
    }
    closeIncomeModal();
  };

  const handleDeleteIncomeEntry = (dateStr, idx) => {
    const newIncome = { ...projIncomeRef.current };
    const raw = newIncome[dateStr];
    const existing = Array.isArray(raw) ? raw
      : raw ? [{ amount: parseFloat(raw.amount ?? raw) || 0, source: raw.source || '' }]
      : [];
    const updated = existing.filter((_, i) => i !== idx);
    if (updated.length === 0) delete newIncome[dateStr];
    else newIncome[dateStr] = updated;
    saveProjectedIncome(newIncome);
  };

  // ── Expense handlers ──────────────────────────────────────────────────────
  const closeExpenseModal = () => { setExpenseModal(null); setExpenseInput(''); setExpenseName(''); };

  const handleAddExpense = () => {
    const amt = parseFloat(expenseInput);
    if (!isNaN(amt) && amt > 0) {
      const newExp = { ...projExpenseRef.current };
      const raw = newExp[expenseModal];
      const existing = Array.isArray(raw) ? raw : raw ? [raw] : [];
      newExp[expenseModal] = [...existing, { amount: amt, name: expenseName.trim() || 'Expense' }];
      saveProjectedExpenses(newExp);
    }
    closeExpenseModal();
  };

  const handleDeleteExpenseEntry = (dateStr, idx) => {
    const newExp = { ...projExpenseRef.current };
    const raw = newExp[dateStr];
    const existing = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const updated = existing.filter((_, i) => i !== idx);
    if (updated.length === 0) delete newExp[dateStr];
    else newExp[dateStr] = updated;
    saveProjectedExpenses(newExp);
  };

  // ── Loan handlers ─────────────────────────────────────────────────────────
  const closeLoanModal = () => { setLoanModal(null); setLoanAmount(''); setLoanDesc(''); setLoanRepayDate(''); };

  const handleAddLoan = () => {
    const amt = parseFloat(loanAmount);
    if (!isNaN(amt) && amt > 0 && loanModal && loanRepayDate) {
      const incomeLabel = loanDesc.trim() || 'Loan';
      const newIncome = { ...projIncomeRef.current };
      const rawInc = newIncome[loanModal];
      const existingInc = Array.isArray(rawInc) ? rawInc
        : rawInc ? [{ amount: parseFloat(rawInc.amount ?? rawInc) || 0, source: rawInc.source || '' }]
        : [];
      newIncome[loanModal] = [...existingInc, { amount: amt, source: incomeLabel }];
      saveProjectedIncome(newIncome);

      const newExp = { ...projExpenseRef.current };
      const rawExp = newExp[loanRepayDate];
      const existingExp = Array.isArray(rawExp) ? rawExp : rawExp ? [rawExp] : [];
      newExp[loanRepayDate] = [...existingExp, { amount: amt, name: `Repay: ${incomeLabel}` }];
      saveProjectedExpenses(newExp);
    }
    closeLoanModal();
  };

  // ── Defer handlers ────────────────────────────────────────────────────────
  const handleDefer = () => {
    if (!deferModal) return;
    const { entry, dateStr, entryIdx, isBillEvent } = deferModal;
    if (!isBillEvent) {
      handleDeleteExpenseEntry(dateStr, entryIdx);
    }
    const newDeferred = [...(deferredItems || []), {
      id: Date.now().toString(),
      name: entry.name || 'Expense',
      amount: entry.amount,
      dateDeferred: dateStr,
      deferUntil: deferIndefinite ? null : deferDate,
      ...(isBillEvent ? { isBillEvent: true, eventId: entry.id, originalDate: dateStr } : {}),
    }];
    saveDeferredItems(newDeferred);
    setDeferModal(null);
    setDeferDate('');
    setDeferIndefinite(false);
  };

  // payDeferred handled at DashboardScreen level (state passed down)

  return (
    <View style={cal.card}>
      {/* Income injection modal */}
      <Modal visible={incomeModal !== null} transparent animationType="fade" onRequestClose={closeIncomeModal}>
        <View style={cal.incOverlay}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={closeIncomeModal} />
          <View style={cal.incBox}>
            <Text style={cal.incTitle}>Projected Income</Text>
            <Text style={cal.incDate}>{incomeModal}</Text>
            <TextInput style={cal.incInput} value={incomeInput} onChangeText={setIncomeInput}
              keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={C.faint} autoFocus />
            <TextInput style={[cal.incInput, { marginTop: 8 }]} value={incomeSource} onChangeText={setIncomeSource}
              placeholder="Source (e.g. Paycheck)" placeholderTextColor={C.faint} />
            <View style={cal.incBtns}>
              <TouchableOpacity style={cal.incCancel} onPress={closeIncomeModal}>
                <Text style={cal.incCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={cal.incSave} onPress={handleAddIncome}>
                <Text style={cal.incSaveTxt}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Expense injection modal */}
      <Modal visible={expenseModal !== null} transparent animationType="fade" onRequestClose={closeExpenseModal}>
        <View style={cal.incOverlay}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={closeExpenseModal} />
          <View style={cal.incBox}>
            <Text style={[cal.incTitle, { color: C.bills }]}>Add Expense</Text>
            <Text style={cal.incDate}>{expenseModal}</Text>
            <TextInput style={cal.incInput} value={expenseInput} onChangeText={setExpenseInput}
              keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={C.faint} autoFocus />
            <TextInput style={[cal.incInput, { marginTop: 8 }]} value={expenseName} onChangeText={setExpenseName}
              placeholder="Description (e.g. Groceries)" placeholderTextColor={C.faint} />
            <View style={cal.incBtns}>
              <TouchableOpacity style={cal.incCancel} onPress={closeExpenseModal}>
                <Text style={cal.incCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[cal.incSave, { backgroundColor: C.bills }]} onPress={handleAddExpense}>
                <Text style={cal.incSaveTxt}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Loan modal */}
      <Modal visible={loanModal !== null} transparent animationType="fade" onRequestClose={closeLoanModal}>
        <View style={cal.incOverlay}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={closeLoanModal} />
          <View style={[cal.incBox, { width: 320 }]}>
            <Text style={[cal.incTitle, { color: '#6366F1' }]}>🏦 Quick Loan</Text>
            <Text style={cal.incDate}>Income on: {loanModal}</Text>
            <TextInput style={cal.incInput} value={loanAmount} onChangeText={setLoanAmount}
              keyboardType="decimal-pad" placeholder="Amount ($)" placeholderTextColor={C.faint} autoFocus />
            <TextInput style={[cal.incInput, { marginTop: 8 }]} value={loanDesc} onChangeText={setLoanDesc}
              placeholder="Description" placeholderTextColor={C.faint} />
            <TextInput style={[cal.incInput, { marginTop: 8 }]} value={loanRepayDate} onChangeText={setLoanRepayDate}
              placeholder="Repay date (YYYY-MM-DD)" placeholderTextColor={C.faint} />
            <Text style={{ fontSize: 11, color: C.faint, marginTop: 6 }}>A repayment expense will be added on the repay date.</Text>
            <View style={cal.incBtns}>
              <TouchableOpacity style={cal.incCancel} onPress={closeLoanModal}>
                <Text style={cal.incCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[cal.incSave, { backgroundColor: '#6366F1' }]} onPress={handleAddLoan}>
                <Text style={cal.incSaveTxt}>Add Loan</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Defer modal */}
      <Modal visible={deferModal !== null} transparent animationType="fade" onRequestClose={() => setDeferModal(null)}>
        <View style={cal.incOverlay}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setDeferModal(null)} />
          <View style={[cal.incBox, { width: 300 }]}>
            <Text style={[cal.incTitle, { color: '#EF4444' }]}>📌 Defer Expense</Text>
            <Text style={cal.incDate}>{deferModal?.entry?.name} — ${parseFloat(deferModal?.entry?.amount || 0).toFixed(2)}</Text>
            <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 10 }}
              onPress={() => setDeferIndefinite(v => !v)}>
              <View style={[cal.checkbox, deferIndefinite && cal.checkboxOn]}>
                {deferIndefinite && <Text style={{ color: '#fff', fontSize: 11 }}>✓</Text>}
              </View>
              <Text style={{ fontSize: 14, color: C.text }}>Indefinite (no due date)</Text>
            </TouchableOpacity>
            {!deferIndefinite && (
              <TextInput style={[cal.incInput, { marginTop: 4 }]} value={deferDate} onChangeText={setDeferDate}
                placeholder="Defer until (YYYY-MM-DD)" placeholderTextColor={C.faint} />
            )}
            <View style={cal.incBtns}>
              <TouchableOpacity style={cal.incCancel} onPress={() => setDeferModal(null)}>
                <Text style={cal.incCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[cal.incSave, { backgroundColor: '#EF4444' }]} onPress={handleDefer}>
                <Text style={cal.incSaveTxt}>Defer</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>


      {/* Header — zIndex:1 lifts the entire header (including the draggable bag) above the grid cells */}
      <View style={[cal.header, { zIndex: 1 }]}>
        <Text style={[cal.title, isMobile && cal.titleMobile]}>{MONTHS[mo]} {yr}</Text>
        <View style={cal.headerRight}>
          {!isMobile && (
            <TouchableOpacity style={cal.todayBtn} onPress={() => { setYr(today.getFullYear()); setMo(today.getMonth()); }}>
              <Text style={cal.todayTxt}>Today</Text>
            </TouchableOpacity>
          )}
          {!isMobile && (
            <Animated.View
              style={[cal.bagToken, isDragging && cal.bagDragging, { transform: dragAnim.getTranslateTransform() }]}
              {...bagResponder.panHandlers}
            >
              <Text style={cal.bagEmoji}>💰</Text>
            </Animated.View>
          )}
          {!isMobile && (
            <Animated.View
              style={[cal.bagToken, cal.bagTokenExpense, isExpenseDragging && cal.bagDragging, { transform: expenseDragAnim.getTranslateTransform() }]}
              {...expenseBagResponder.panHandlers}
            >
              <Text style={cal.bagEmoji}>💸</Text>
            </Animated.View>
          )}
          {!isMobile && (
            <Animated.View
              style={[cal.bagToken, cal.bagTokenLoan, isLoanDragging && cal.bagDragging, { transform: loanDragAnim.getTranslateTransform() }]}
              {...loanBagResponder.panHandlers}
            >
              <Text style={[cal.bagEmoji, { fontSize: 14 }]}>🏦</Text>
            </Animated.View>
          )}
          <TouchableOpacity style={cal.navBtn} onPress={goBack}><Text style={cal.navTxt}>‹</Text></TouchableOpacity>
          <TouchableOpacity style={cal.navBtn} onPress={goFwd}><Text style={cal.navTxt}>›</Text></TouchableOpacity>
        </View>
      </View>

      {/* Day headers */}
      <View style={cal.dayRow}>
        {dayHeaders.map((d, i) => (
          <View key={i} style={cal.dayHead}><Text style={cal.dayHeadTxt}>{d}</Text></View>
        ))}
      </View>

      {/* Grid */}
      <View ref={gridRef} nativeID="powerdars-cal-grid" onLayout={onGridLayout}>
      {Array.from({ length: 6 }, (_, wi) => (
        <View key={wi} style={cal.week}>
          {cells.slice(wi * 7, wi * 7 + 7).map((cell, di) => {
            const isToday = cell.cur && cell.day === today.getDate() && mo === today.getMonth() && yr === today.getFullYear();
            const events = cell.str
              ? (billsByDate[cell.str] || []).filter(ev => !suppressedBillKeys.has(`${ev.id}-${cell.str}`))
              : [];
            const timeEvents = cell.str ? (alertsByDate[cell.str] || []) : [];
            const courtEvents = cell.str ? (courtEventsByDate[cell.str] || []) : [];
            const proj = cell.str ? projection[cell.str] : null;
            const incRaw = cell.str ? projectedIncome[cell.str] : null;
            const incEntries = incRaw == null ? []
              : Array.isArray(incRaw) ? incRaw
              : [{ amount: parseFloat(incRaw.amount ?? incRaw) || 0, source: incRaw.source || '' }];
            const incAmt = incEntries.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
            const expRaw = cell.str ? (projectedExpenses || {})[cell.str] : null;
            const expEntries = expRaw == null ? []
              : Array.isArray(expRaw) ? expRaw
              : [expRaw];
            const cellDate = cell.str ? new Date(cell.str + 'T00:00:00') : null;
            const isFuture = cell.cur && cellDate && cellDate >= now;

            return (
              <View key={di} style={[cal.cell, isMobile && cal.cellMobile, isToday && cal.cellToday, cell.cur && cell.str && (cell.str === dragOverStr || cell.str === expenseDragOverStr || cell.str === loanDragOverStr || cell.str === billDragOverStr) && cal.cellDrop]}>
                {/* Day number row + projected end-of-day balance */}
                <View style={cal.dayNum}>
                  <Text style={[cal.dayTxt, isMobile && cal.dayTxtMobile, !cell.cur && cal.dayMuted, isToday && cal.dayTxtToday]}>
                    {cell.day}
                  </Text>
                  {isToday && <View style={cal.dot} />}
                  {!isMobile && proj && (
                    <Text style={[cal.projBal, { color: proj.balance >= 0 ? C.income : C.bills }]}>
                      {proj.balance < 0 ? '-' : ''}${Math.abs(proj.balance).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </Text>
                  )}
                </View>

                {/* Desktop chips */}
                {!isMobile && (() => {
                  const rows = [];
                  incEntries.forEach((entry, eidx) => {
                    const eAmt = parseFloat(entry.amount) || 0;
                    if (eAmt <= 0) return;
                    rows.push(
                      <View key={`inc-${eidx}`} style={[cal.chip, { backgroundColor: '#DCFCE7', flexDirection: 'row', alignItems: 'center' }]}>
                        <Text style={[cal.chipName, { color: C.income, flex: 1 }]} numberOfLines={1}>💰 {entry.source || 'Income'}</Text>
                        <Text style={[cal.chipAmt, { color: C.income }]}>+${eAmt.toLocaleString('en-US', { maximumFractionDigits: 0 })}</Text>
                        <TouchableOpacity onPress={() => handleDeleteIncomeEntry(cell.str, eidx)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                          <Text style={{ fontSize: 10, color: C.income, marginLeft: 4, opacity: 0.6 }}>✕</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  });
                  expEntries.forEach((entry, eidx) => {
                    rows.push(
                      <ExpenseChip
                        key={`exp-${eidx}`}
                        entry={entry}
                        eidx={eidx}
                        dateStr={cell.str}
                        onDelete={handleDeleteExpenseEntry}
                      />
                    );
                  });
                  const slots = Math.max(0, 3 - incEntries.length - expEntries.length);
                  events.slice(0, slots).forEach((ev, ei) => {
                    const insuf = proj?.insufficient?.has(ev.id);
                    if (ev.category === 'income') {
                      rows.push(
                        <View key={ei} style={[cal.chip, { backgroundColor: '#DCFCE7' }]}>
                          <Text style={[cal.chipName, { color: C.income }]} numberOfLines={1}>{ev.name}</Text>
                          <Text style={[cal.chipAmt, { color: C.income }]}>+${Math.abs(ev.amount).toFixed(0)}</Text>
                        </View>
                      );
                    } else {
                      rows.push(
                        <BillChip key={ei} ev={ev} dateStr={cell.str} insuf={insuf} onDefer={setDeferModal} />
                      );
                    }
                  });
                  const remainingSlots = Math.max(0, slots - events.length);
                  timeEvents.slice(0, remainingSlots).forEach((alert, ai) => {
                    rows.push(
                      <View key={`time-${alert.id || ai}`} style={[cal.chip, cal.timeChip]}>
                        <Text style={cal.timeChipName} numberOfLines={1}>⏳ {alert.title || 'Time alert'}{alert.deadlineTime ? ` · ${alert.deadlineTime}` : ''}</Text>
                      </View>
                    );
                  });
                  const courtSlots = Math.max(0, remainingSlots - timeEvents.length);
                  courtEvents.slice(0, courtSlots).forEach((ticket, ci) => {
                    rows.push(
                      <View key={`court-${ticket.id || ci}`} style={[cal.chip, cal.courtChip]}>
                        <Text style={cal.courtChipName} numberOfLines={1}>⚖️ {ticket.violationCharge || ticket.raw || 'Court hearing'}</Text>
                      </View>
                    );
                  });
                  const overflow = events.length + timeEvents.length + courtEvents.length - slots;
                  if (overflow > 0) rows.push(<Text key="ov" style={cal.overflow}>+{overflow} more</Text>);
                  return rows;
                })()}

                {/* Mobile: dots */}
                {isMobile && (events.length > 0 || timeEvents.length > 0 || courtEvents.length > 0) && (
                  <View style={cal.dotRow}>
                    {events.slice(0, 3).map((ev, ei) => (
                      <View key={ei} style={[cal.eventDot, {
                        backgroundColor: proj?.insufficient?.has(ev.id) ? C.bills : (CAT_COLOR[ev.category] || C.other)
                      }]} />
                    ))}
                    {timeEvents.slice(0, Math.max(0, 3 - events.length)).map((alert, ai) => (
                      <View key={`time-${alert.id || ai}`} style={[cal.eventDot, cal.timeEventDot]} />
                    ))}
                    {courtEvents.slice(0, Math.max(0, 3 - events.length - timeEvents.length)).map((ticket, ci) => (
                      <View key={`court-dot-${ticket.id || ci}`} style={[cal.eventDot, cal.courtEventDot]} />
                    ))}
                  </View>
                )}
                {isMobile && timeEvents.slice(0, 1).map(alert => (
                  <Text key={`time-label-${alert.id}`} numberOfLines={1} style={cal.mobileTimeLabel}>{alert.title || 'Time alert'}</Text>
                ))}
                {isMobile && courtEvents.slice(0, 1).map((ticket, ci) => (
                  <Text key={`court-label-${ticket.id || ci}`} numberOfLines={1} style={cal.mobileCourtLabel}>⚖ {ticket.violationCharge || ticket.raw || 'Court'}</Text>
                ))}
              </View>
            );
          })}
        </View>
      ))}
      </View>

      {/* Legend */}
      <View style={[cal.legend, isMobile && cal.legendMobile]}>
        {Object.entries(CAT_COLOR).map(([cat, col]) => (
          <View key={cat} style={cal.legendItem}>
            <View style={[cal.legendDot, { backgroundColor: col }]} />
            <Text style={cal.legendTxt}>{cat.charAt(0).toUpperCase() + cat.slice(1)}</Text>
          </View>
        ))}
        <View style={cal.legendItem}>
          <View style={[cal.legendDot, { backgroundColor: C.bills, borderWidth: 1, borderColor: C.bills }]} />
          <Text style={cal.legendTxt}>⚠ Insufficient</Text>
        </View>
        <View style={cal.legendItem}>
          <View style={[cal.legendDot, { backgroundColor: '#EF4444' }]} />
          <Text style={cal.legendTxt}>Time alert</Text>
        </View>
      </View>
    </View>
  );
}

const BANK_TYPES = ['checking', 'savings', 'investment'];

// Monthly dars docs (id "YYYY-MM") coexist with older daily docs (id
// "YYYY-MM-DD") left over from before DARS switched to monthly-only review.
// A plain string sort ranks "2026-07-30" above "2026-07", so a leftover
// daily entry would always outrank that month's real (and more current)
// monthly doc — pad the shorter key so a monthly doc always sorts after
// any daily doc from that same month.
function dateSortKey(dateStr) {
  const d = dateStr || '';
  return d.length === 7 ? d + '~' : d;
}

function getLatestValue(darsHistory, accountId, fieldId) {
  const entries = Object.values(darsHistory).sort((a, b) => dateSortKey(b.date).localeCompare(dateSortKey(a.date)));
  for (const e of entries) {
    if (e.entries?.[accountId]?.[fieldId] !== undefined) return e.entries[accountId][fieldId];
  }
  return null;
}

function getSparklineData(darsHistory, accountId, fieldId) {
  return Object.values(darsHistory)
    .sort((a, b) => dateSortKey(a.date).localeCompare(dateSortKey(b.date)))
    .slice(-10)
    .map(e => e.entries?.[accountId]?.[fieldId])
    .filter(v => v !== undefined && v !== null && v !== '');
}

function LiveDot() {
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.25, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      ])
    ).start();
  }, []);
  return (
    <Animated.View style={{
      width: 8, height: 8, borderRadius: 4,
      backgroundColor: '#22C55E',
      marginLeft: 6,
      alignSelf: 'center',
      opacity: pulse,
      shadowColor: '#22C55E',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 1,
      shadowRadius: 4,
    }} />
  );
}

function AccountRow({ acc, darsHistory, color, isMobile, onPress, onRelinkAccount, onChoosePlaidAccount, isLive, plaidBalance, hasPlaidMapping = false }) {
  const pf = acc.fields?.find(f => f.type === 'currency') || acc.fields?.[0];
  const hasLiveBalance = isLive && plaidBalance !== null && plaidBalance !== undefined && plaidBalance !== '' && Number.isFinite(Number(plaidBalance));
  const rawVal = isLive
    ? (hasLiveBalance ? plaidBalance : null)
    : (pf ? getLatestValue(darsHistory, acc.id, pf.id) : null);
  const val = rawVal != null ? String(rawVal) : null;
  const spark = pf ? getSparklineData(darsHistory, acc.id, pf.id) : [];
  const isNeg = val !== null && parseFloat(val) < 0;
  const Wrapper = onPress ? TouchableOpacity : View;
  return (
    <Wrapper
      style={[pnl.row, isMobile && pnl.rowMobile]}
      {...(onPress ? { onPress: () => onPress(acc), activeOpacity: 0.6 } : {})}
    >
      <View style={[pnl.icon, { backgroundColor: color + '20' }]}>
        <IconView icon={acc.icon || ICONS[acc.type] || ICONS.checking} size={20} />
      </View>
      <View style={pnl.info}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={pnl.acctName}>{acc.name}</Text>
          {hasLiveBalance && <LiveDot />}
        </View>
        {acc.lastFour && <Text style={pnl.acctSub}>•••• {acc.lastFour}</Text>}
        <Text style={[pnl.balance, isNeg && pnl.balanceNeg]}>
          {val !== null ? fmtCurrency(val) : '—'}
        </Text>
        <Text style={pnl.balanceLabel}>{pf ? pf.label : 'Balance'}{hasLiveBalance ? ' · Plaid' : ''}</Text>
        {isLive && onChoosePlaidAccount && (
          <TouchableOpacity onPress={() => onChoosePlaidAccount(acc.id)} accessibilityRole="button">
            <Text style={pnl.reconnectTxt}>{hasPlaidMapping ? 'Change linked account' : 'Select linked account'}</Text>
          </TouchableOpacity>
        )}
        {isLive && !hasLiveBalance && onRelinkAccount && (
          <TouchableOpacity onPress={() => onRelinkAccount(acc.id)} accessibilityRole="button">
            <Text style={pnl.reconnectTxt}>Reconnect bank</Text>
          </TouchableOpacity>
        )}
      </View>
      {!isMobile && <Sparkline data={spark} color={color} width={90} height={36} />}
    </Wrapper>
  );
}

// ─── BanksPanel ───────────────────────────────────────────────────────────────
function BanksPanel({ accounts, darsHistory, isMobile, onEditAccount, plaidLinkedIds, plaidBalances, plaidAccountMappings, plaidNeedsSelection, onSyncBalances, onRelinkAccount, onChoosePlaidAccount, syncingBalances, syncMessage, syncError }) {
  const ACCT_COLORS = ['#3B82F6','#A855F7','#F59E0B','#22C55E','#EF4444','#06B6D4'];
  const bankAccounts = accounts.filter(a => BANK_TYPES.includes(a.type));

  const netWorth = bankAccounts.reduce((sum, acc) => {
    const isLive = plaidLinkedIds?.has(acc.id);
    const pb = plaidBalances?.[acc.id];
    if (isLive) {
      return pb !== null && pb !== undefined && pb !== '' && Number.isFinite(Number(pb))
        ? sum + Number(pb)
        : sum;
    }
    const pf = acc.fields?.[0];
    if (!pf) return sum;
    const val = getLatestValue(darsHistory, acc.id, pf.id);
    if (val === null) return sum;
    const n = parseFloat(val);
    return isNaN(n) ? sum : sum + n;
  }, 0);

  if (bankAccounts.length === 0) return null;

  return (
    <View style={pnl.card}>
      <View style={pnl.header}>
        <Text style={pnl.title}>Banks</Text>
        <TouchableOpacity
          style={[pnl.syncBtn, syncingBalances && { opacity: 0.55 }]}
          onPress={onSyncBalances}
          disabled={syncingBalances}
          accessibilityRole="button"
          accessibilityLabel={syncingBalances ? 'Refreshing bank balances' : 'Refresh bank balances'}
        >
          <Text style={pnl.syncTxt}>{syncingBalances ? 'Refreshing…' : '↻ Refresh'}</Text>
        </TouchableOpacity>
      </View>
      {bankAccounts.map((acc, idx) => (
        <AccountRow
          key={acc.id}
          acc={acc}
          darsHistory={darsHistory}
          color={acc.color || ACCT_COLORS[idx % ACCT_COLORS.length]}
          isMobile={isMobile}
          onPress={plaidLinkedIds?.has(acc.id) ? undefined : onEditAccount}
          onRelinkAccount={onRelinkAccount}
          onChoosePlaidAccount={onChoosePlaidAccount}
          isLive={plaidLinkedIds?.has(acc.id)}
          plaidBalance={plaidBalances?.[acc.id]}
          hasPlaidMapping={!!plaidAccountMappings?.[acc.id] && !plaidNeedsSelection?.has(acc.id)}
        />
      ))}
      {!!syncMessage && <Text style={[pnl.syncMessage, syncError && { color: C.bills }]}>{syncMessage}</Text>}
      <View style={pnl.totalFooter}>
        <Text style={pnl.nwLabel}>Net Worth</Text>
        <Text style={pnl.nwValue}>{fmtCurrency(netWorth)}</Text>
      </View>
    </View>
  );
}

// ─── BankBalanceModal ───────────────────────────────────────────────────────
function BankBalanceModal({ account, darsHistory, onClose, onSave }) {
  const [values, setValues] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!account) return;
    const init = {};
    (account.fields || []).forEach(f => {
      const v = getLatestValue(darsHistory, account.id, f.id);
      init[f.id] = v !== null && v !== undefined ? String(v) : '';
    });
    setValues(init);
  }, [account, darsHistory]);

  if (!account) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(account.id, values);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={mds.overlay}>
        <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={onClose} />
        <View style={[mds.box, { width: 340 }]}>
          <Text style={mds.title}>{account.icon ? `${account.icon} ` : ''}{account.name}</Text>
          {(account.fields || []).map(field => (
            <View key={field.id}>
              <Text style={mds.label}>{field.label}</Text>
              <TextInput
                style={mds.input}
                value={values[field.id] ?? ''}
                onChangeText={v => setValues(prev => ({ ...prev, [field.id]: v }))}
                keyboardType={field.type === 'currency' || field.type === 'number' ? 'decimal-pad' : 'default'}
                placeholder={field.type === 'currency' ? '0.00' : '—'}
                placeholderTextColor={C.faint}
                autoFocus
              />
            </View>
          ))}
          <View style={mds.btnRow}>
            <TouchableOpacity style={mds.cancelBtn} onPress={onClose}>
              <Text style={mds.cancelTxt}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[mds.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSave} disabled={saving}>
              <Text style={mds.saveTxt}>{saving ? 'Saving…' : 'Save'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function PlaidAccountPicker({ visible, accountName, accounts, appAccounts, loading, error, onSelect, onClose }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={mds.overlay}>
        <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={onClose} />
        <View style={[mds.box, { width: 360, maxWidth: '92%' }]}>
          <Text style={mds.title}>Choose bank account</Text>
          <Text style={[mds.label, { marginBottom: 12 }]}>Select the Plaid account for {accountName || 'this account'}.</Text>
          {loading ? <Text style={mds.label}>Loading accounts…</Text> : null}
          {!!error && <Text style={[mds.label, { color: C.bills }]}>{error}</Text>}
          {!loading && accounts.map(account => {
            const mappedElsewhere = (account.mappedToAccountIds || []).filter(id => id !== appAccounts?.currentAccountId);
            const mappedNames = mappedElsewhere.map(id => appAccounts?.items?.find(item => item.id === id)?.name || 'another PowerSync account');
            const isSelected = (account.mappedToAccountIds || []).includes(appAccounts?.currentAccountId);
            const disabled = mappedElsewhere.length > 0;
            return (
            <TouchableOpacity key={account.id} style={[mds.pickerRow, disabled && { opacity: 0.58 }]} onPress={() => onSelect(account.id)} disabled={disabled}>
              <Text style={mds.pickerName}>{account.name || 'Bank account'}</Text>
              <Text style={mds.label}>{[account.type, account.subtype, account.mask ? `••${account.mask}` : null].filter(Boolean).join(' · ')}</Text>
              {disabled && <Text style={mds.label}>Already linked to {mappedNames.join(', ')}</Text>}
              {isSelected && <Text style={[mds.label, { color: C.income }]}>Currently selected</Text>}
            </TouchableOpacity>
          );})}
          <View style={mds.btnRow}>
            <TouchableOpacity style={mds.cancelBtn} onPress={onClose}><Text style={mds.cancelTxt}>Close</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── AccountSection ────────────────────────────────────────────────────────────
function AccountSection({ title, types, accounts, darsHistory, isMobile, footerLabel, footerColor, plaidLinkedIds, plaidBalances }) {
  const ACCT_COLORS = ['#3B82F6','#A855F7','#F59E0B','#22C55E','#EF4444','#06B6D4'];
  const filtered = accounts.filter(a => types.includes(a.type));
  if (filtered.length === 0) return null;

  const total = filtered.reduce((sum, acc) => {
    const pf = acc.fields?.find(f => f.type === 'currency');
    if (!pf) return sum;
    const val = getLatestValue(darsHistory, acc.id, pf.id);
    if (val === null) return sum;
    const n = parseFloat(val);
    return isNaN(n) ? sum : sum + Math.abs(n);
  }, 0);

  return (
    <View style={pnl.card}>
      <View style={pnl.header}>
        <Text style={pnl.title}>{title}</Text>
      </View>
      {filtered.map((acc, idx) => (
        <AccountRow
          key={acc.id}
          acc={acc}
          darsHistory={darsHistory}
          color={acc.color || ACCT_COLORS[idx % ACCT_COLORS.length]}
          isMobile={isMobile}
          isLive={plaidLinkedIds?.has(acc.id)}
          plaidBalance={plaidBalances?.[acc.id]}
        />
      ))}
      {footerLabel && (
        <View style={pnl.totalFooter}>
          <Text style={pnl.nwLabel}>{footerLabel}</Text>
          <Text style={[pnl.nwValue, footerColor && { color: footerColor }]}>{fmtCurrency(total)}</Text>
        </View>
      )}
    </View>
  );
}

// ─── UpcomingBills ────────────────────────────────────────────────────────────
function UpcomingBills({ bills }) {
  const sorted = useMemo(() =>
    [...bills].filter(b => b.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5),
    [bills]
  );

  const getIcon = (cat) => ICONS[cat] || ICONS.bills;

  return (
    <View style={up.card}>
      <View style={up.header}>
        <Text style={up.title}>Upcoming</Text>
        <TouchableOpacity><Text style={up.viewAll}>View all</Text></TouchableOpacity>
      </View>
      {sorted.length === 0 ? (
        <Text style={up.empty}>No upcoming bills.</Text>
      ) : (
        sorted.map(bill => {
          const days = daysUntil(bill.dueDate);
          const col = CAT_COLOR[bill.category] || C.other;
          const sign = bill.category === 'income' ? '+' : '-';
          const dueTxt = days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow'
            : days < 0 ? `${Math.abs(days)}d overdue` : `Due in ${days} days`;
          return (
            <View key={bill.id} style={up.row}>
              <View style={[up.icon, { backgroundColor: col + '18' }]}>
                <Text style={up.iconTxt}>{bill.icon || getIcon(bill.category)}</Text>
              </View>
              <View style={up.info}>
                <Text style={up.name}>{bill.name}</Text>
                <Text style={[up.due, days < 0 && { color: C.bills }]}>{dueTxt}</Text>
              </View>
              <Text style={[up.amount, { color: bill.category === 'income' ? C.income : C.bills }]}>
                {sign}${Math.abs(bill.amount || 0).toFixed(2)}
              </Text>
            </View>
          );
        })
      )}
    </View>
  );
}

// ─── MonthlyBillsTracker ──────────────────────────────────────────────────────
function MonthlyBillsTracker({ bills, scheduledCreditBills = [], billPayments, onTogglePaid, unscheduledCreditBills = [], onScheduleCreditBill, cellsRef, onHoverChange, isMobile, yr, mo }) {
  const [billScheduleModal, setBillScheduleModal] = useState(null);
  const [billScheduleDate, setBillScheduleDate] = useState('');
  const today = new Date();
  const isCurrentMonth = yr === today.getFullYear() && mo === today.getMonth();
  const todayDay = isCurrentMonth ? today.getDate() : null;
  const yearMonth = `${yr}-${String(mo + 1).padStart(2, '0')}`;
  const monthName = MONTHS[mo];
  const monthLabel = `${monthName} ${yr}`;

  // Bills from the bills collection
  const collectionBills = useMemo(() =>
    bills.filter(b => b.dueDate && b.dueDate.startsWith(yearMonth)),
    [bills, yearMonth]
  );

  // Unscheduled account bills sit in the list too (no dueDate yet), sorted
  // ahead of dated bills so they're easy to find and drag onto a day.
  const monthBills = useMemo(() =>
    [...collectionBills, ...scheduledCreditBills, ...unscheduledCreditBills]
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')),
    [collectionBills, scheduledCreditBills, unscheduledCreditBills]
  );

  const paidIds = useMemo(() => new Set((billPayments || {})[yearMonth] || []), [billPayments, yearMonth]);

  // A bill with nothing owed this month is already "paid" — no amount to collect.
  const isBillPaid = useCallback((b) => (b.amount || 0) === 0 || paidIds.has(b.id), [paidIds]);

  // Index to insert TODAY line: first *dated* bill with day >= todayDay
  // (undated/unscheduled bills sort first and are skipped here). Only
  // meaningful when viewing the actual current month.
  const todayLineAt = useMemo(() => {
    if (!isCurrentMonth) return -1;
    const idx = monthBills.findIndex(b => b.dueDate && parseInt(b.dueDate.split('-')[2], 10) >= todayDay);
    return idx === -1 ? monthBills.length : idx;
  }, [monthBills, todayDay, isCurrentMonth]);

  const totalOwed = useMemo(() =>
    monthBills.filter(b => b.category !== 'income').reduce((s, b) => s + Math.abs(b.amount || 0), 0),
    [monthBills]
  );
  const paidOwed = useMemo(() =>
    monthBills.filter(b => b.category !== 'income' && isBillPaid(b)).reduce((s, b) => s + Math.abs(b.amount || 0), 0),
    [monthBills, isBillPaid]
  );
  // Count against this month's actual bills, not stale ids left in billPayments
  // from bills that no longer exist (e.g. after removing due-date auto-bills).
  const paidCount = useMemo(() =>
    monthBills.filter(isBillPaid).length,
    [monthBills, isBillPaid]
  );

  const TodayDivider = () => (
    <View style={mbt.todayLine}>
      <View style={mbt.todayBar} />
      <Text style={mbt.todayTxt}>TODAY</Text>
      <View style={mbt.todayBar} />
    </View>
  );

  return (
    <View style={mbt.card}>
      <View style={mbt.header}>
        <Text style={mbt.title}>{monthLabel} Bills</Text>
        <View style={mbt.headerRight}>
          <Text style={mbt.paidCount}>{paidCount}/{monthBills.length} paid</Text>
          {totalOwed > 0 && (
            <Text style={mbt.paidAmt}>${paidOwed.toFixed(0)}/${totalOwed.toFixed(0)}</Text>
          )}
        </View>
      </View>

      {/* Mobile: tap-to-schedule modal (no pointer drag on touch) */}
      <Modal visible={billScheduleModal !== null} transparent animationType="fade" onRequestClose={() => setBillScheduleModal(null)}>
        <View style={cal.incOverlay}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setBillScheduleModal(null)} />
          <View style={cal.incBox}>
            <Text style={cal.incTitle}>Schedule Payment</Text>
            <Text style={cal.incDate}>{billScheduleModal?.name} — ${parseFloat(billScheduleModal?.amount || 0).toFixed(2)}</Text>
            <TextInput style={cal.incInput} value={billScheduleDate} onChangeText={setBillScheduleDate}
              placeholder="Payment date (YYYY-MM-DD)" placeholderTextColor={C.faint} autoFocus />
            <View style={cal.incBtns}>
              <TouchableOpacity style={cal.incCancel} onPress={() => setBillScheduleModal(null)}>
                <Text style={cal.incCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={cal.incSave}
                onPress={() => {
                  if (billScheduleDate.trim() && billScheduleModal) {
                    onScheduleCreditBill(billScheduleModal.accountId, billScheduleDate.trim(), billScheduleModal.amount, billScheduleModal.name, billScheduleModal.icon);
                  }
                  setBillScheduleModal(null);
                }}
              >
                <Text style={cal.incSaveTxt}>Schedule</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {monthBills.length === 0 ? (
        <>
          {isCurrentMonth && <TodayDivider />}
          <Text style={mbt.empty}>No bills scheduled for {monthLabel}.</Text>
        </>
      ) : (
        <>
          {todayLineAt === 0 && <TodayDivider />}
          {monthBills.map((bill, idx) => {
            const isUnscheduled = !bill.dueDate;
            const day = isUnscheduled ? null : parseInt(bill.dueDate.split('-')[2], 10);
            const isPast = isCurrentMonth && day !== null && day < todayDay;
            const isToday = isCurrentMonth && day !== null && day === todayDay;
            const isPaid = isBillPaid(bill);
            const isOverdue = isPast && !isPaid;
            const canSchedule = isUnscheduled && !isPaid;

            const rowStyle = [mbt.billRow, isOverdue && mbt.billRowOverdue, isPaid && mbt.billRowPaid];
            const infoAmount = (
              <>
                <View style={mbt.billInfo}>
                  <Text style={[mbt.billName, isPaid && mbt.billNameDone, isOverdue && mbt.billNameOverdue]}>
                    {bill.icon ? `${bill.icon} ` : ''}{bill.name}
                  </Text>
                  <Text style={[mbt.billDue, isOverdue && { color: C.bills }, isToday && { color: C.reminder, fontWeight: '600' }]}>
                    {isUnscheduled
                      ? (canSchedule ? (isMobile ? 'Tap to schedule' : 'Drag onto a day to schedule') : 'No amount due')
                      : (isToday ? 'Due today' : isPast ? `Was due ${monthName.slice(0,3)} ${day}` : `Due ${monthName.slice(0,3)} ${day}`)}
                  </Text>
                </View>
                <Text style={[
                  mbt.billAmt,
                  bill.category === 'income' ? { color: C.income } : { color: C.text },
                  isOverdue && { color: C.bills },
                  isPaid && { color: C.faint },
                ]}>
                  {bill.category === 'income' ? '+' : '-'}${Math.abs(bill.amount || 0).toFixed(2)}
                </Text>
              </>
            );

            // The checkbox is its own tap target so a bill can be checked off
            // directly, whether or not it's ever been dragged onto a day.
            return (
              <React.Fragment key={bill.id}>
                <View style={rowStyle}>
                  <TouchableOpacity
                    onPress={() => onTogglePaid(bill.id, yearMonth)}
                    activeOpacity={0.6}
                    disabled={(bill.amount || 0) === 0}
                  >
                    <View style={[mbt.checkbox, isPaid && mbt.checkboxDone, isOverdue && mbt.checkboxOverdue]}>
                      {isPaid && <Text style={mbt.checkmark}>✓</Text>}
                    </View>
                  </TouchableOpacity>
                  {canSchedule ? (
                    <DraggableBillRow
                      style={mbt.billRowMain}
                      cellsRef={cellsRef}
                      onHoverChange={onHoverChange}
                      onDrop={(dateStr) => onScheduleCreditBill(bill.accountId, dateStr, bill.amount, bill.name, bill.icon)}
                      onTapSchedule={() => { setBillScheduleDate(''); setBillScheduleModal(bill); }}
                      isMobile={isMobile}
                    >
                      {infoAmount}
                    </DraggableBillRow>
                  ) : (
                    <TouchableOpacity
                      style={mbt.billRowMain}
                      onPress={() => onTogglePaid(bill.id, yearMonth)}
                      activeOpacity={0.7}
                      disabled={(bill.amount || 0) === 0}
                    >
                      {infoAmount}
                    </TouchableOpacity>
                  )}
                </View>
                {idx + 1 === todayLineAt && idx + 1 < monthBills.length && <TodayDivider />}
              </React.Fragment>
            );
          })}
          {todayLineAt === monthBills.length && <TodayDivider />}
        </>
      )}
    </View>
  );
}

// ─── DeferredItem (animated shaking box) ─────────────────────────────────────
function DeferredItem({ item, onPress }) {
  const shakeAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const shake = () => Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 5, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -5, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 4, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -4, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
    ]).start();
    shake();
    const id = setInterval(shake, 5000);
    return () => clearInterval(id);
  }, []);
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.8}>
      <Animated.View style={[dfr.box, { transform: [{ translateX: shakeAnim }] }]}>
        <Text style={dfr.marker}>DEFERRED</Text>
        <Text style={dfr.name} numberOfLines={2}>{item.name}</Text>
        <Text style={dfr.amt}>-${parseFloat(item.amount || 0).toFixed(2)}</Text>
        {item.deferUntil && <Text style={dfr.until}>until {item.deferUntil}</Text>}
        <Text style={dfr.tapHint}>Tap to pay</Text>
      </Animated.View>
    </TouchableOpacity>
  );
}

function DeferredPanel({ deferredItems, onPay }) {
  if (!deferredItems || deferredItems.length === 0) return null;
  return (
    <View style={[pnl.card, { borderWidth: 1.5, borderColor: '#EF4444' }]}>
      <View style={pnl.header}>
        <Text style={[pnl.title, { color: '#EF4444' }]}>⚠️ Deferred Items</Text>
        <Text style={{ fontSize: 12, color: C.faint }}>{deferredItems.length} item{deferredItems.length !== 1 ? 's' : ''}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {deferredItems.map(item => (
          <DeferredItem key={item.id} item={item} onPress={() => onPay(item)} />
        ))}
      </View>
    </View>
  );
}

// ─── Mini calendar date picker ────────────────────────────────────────────────
const CAL_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const CAL_DAYS   = ['Su','Mo','Tu','We','Th','Fr','Sa'];

function MiniCalendarPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  const parsed = value ? new Date(value + 'T00:00:00') : null;
  const [yr, setYr] = useState(parsed ? parsed.getFullYear() : today.getFullYear());
  const [mo, setMo] = useState(parsed ? parsed.getMonth() : today.getMonth());

  const pad2 = n => String(n).padStart(2, '0');
  const daysInMo = new Date(yr, mo + 1, 0).getDate();
  const firstDay = new Date(yr, mo, 1).getDay();
  const cells = Array(firstDay).fill(null);
  for (let d = 1; d <= daysInMo; d++) cells.push(d);

  const prevMo = () => { if (mo === 0) { setYr(y => y - 1); setMo(11); } else setMo(m => m - 1); };
  const nextMo = () => { if (mo === 11) { setYr(y => y + 1); setMo(0); } else setMo(m => m + 1); };

  const displayLabel = value
    ? new Date(value + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : 'Select due date…';

  return (
    <>
      <TouchableOpacity style={[trk.input, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
        onPress={() => setOpen(true)} activeOpacity={0.7}>
        <Text style={{ fontSize: 14, color: value ? C.text : C.faint }}>📅 {displayLabel}</Text>
        {value && (
          <TouchableOpacity onPress={() => onChange(null)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
            <Text style={{ fontSize: 12, color: C.faint }}>✕</Text>
          </TouchableOpacity>
        )}
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setOpen(false)} />
        <View style={mcp.box}>
          {/* Nav */}
          <View style={mcp.nav}>
            <TouchableOpacity onPress={prevMo} style={mcp.navBtn}><Text style={mcp.navTxt}>‹</Text></TouchableOpacity>
            <Text style={mcp.monthLbl}>{CAL_MONTHS[mo]} {yr}</Text>
            <TouchableOpacity onPress={nextMo} style={mcp.navBtn}><Text style={mcp.navTxt}>›</Text></TouchableOpacity>
          </View>
          {/* Day headers */}
          <View style={mcp.dayRow}>
            {CAL_DAYS.map(d => <Text key={d} style={mcp.dayHdr}>{d}</Text>)}
          </View>
          {/* Grid */}
          {Array.from({ length: Math.ceil(cells.length / 7) }, (_, wi) => (
            <View key={wi} style={mcp.week}>
              {cells.slice(wi * 7, wi * 7 + 7).map((day, di) => {
                const ds = day ? `${yr}-${pad2(mo + 1)}-${pad2(day)}` : null;
                const isSel = ds === value;
                const isToday = day === today.getDate() && mo === today.getMonth() && yr === today.getFullYear();
                return (
                  <TouchableOpacity key={di} disabled={!day}
                    style={[mcp.cell, isSel && mcp.cellSel, isToday && !isSel && mcp.cellToday]}
                    onPress={() => { if (ds) { onChange(ds); setOpen(false); } }}>
                    <Text style={[mcp.cellTxt, isSel && mcp.cellTxtSel, isToday && !isSel && { color: C.primary, fontWeight: '700' }]}>
                      {day || ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      </Modal>
    </>
  );
}

// ─── Countdown hook ───────────────────────────────────────────────────────────
function useCountdown(dueDate) {
  const [label, setLabel] = useState('');
  useEffect(() => {
    const update = () => {
      if (!dueDate || typeof dueDate !== 'string' || !dueDate.trim()) { setLabel(''); return; }
      const due = new Date(dueDate.trim() + 'T23:59:59');
      if (isNaN(due.getTime())) { setLabel(''); return; }
      const diff = due - new Date();
      if (diff <= 0) { setLabel('OVERDUE'); return; }
      const days  = Math.floor(diff / 86400000);
      const hours = Math.floor((diff % 86400000) / 3600000);
      const mins  = Math.floor((diff % 3600000) / 60000);
      const secs  = Math.floor((diff % 60000) / 1000);
      const ms    = Math.floor((diff % 1000) / 10);
      const msStr = String(ms).padStart(2, '0');
      const secStr = `${secs}.${msStr}s`;
      if (days > 0)       setLabel(`${days}d ${hours}h ${mins}m ${secStr} left`);
      else if (hours > 0) setLabel(`${hours}h ${mins}m ${secStr} left`);
      else                setLabel(`${mins}m ${secStr} left`);
    };
    update();
    const id = setInterval(update, 30);
    return () => clearInterval(id);
  }, [dueDate]);
  return label;
}

function TimeSensitiveTask({ task, onToggle, onDelete }) {
  const countdown = useCountdown(task.dueDate);
  const isOverdue = countdown === 'OVERDUE';
  const shakeX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const shake = () => Animated.sequence([
      Animated.timing(shakeX, { toValue: -6, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 6,  duration: 60, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: -4, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 4,  duration: 60, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 0,  duration: 60, useNativeDriver: true }),
    ]).start();
    shake();
    const id = setInterval(shake, 4000);
    return () => clearInterval(id);
  }, []);

  return (
    <Animated.View style={{ transform: [{ translateX: shakeX }] }}>
      <TouchableOpacity style={[trk.urgentBox, isOverdue && trk.urgentBoxOverdue]}
        onPress={() => onToggle(task.id, task.completed)} activeOpacity={0.8}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[trk.urgentTitle, task.completed && trk.taskDone]} numberOfLines={2}>{task.title}</Text>
          <TouchableOpacity onPress={() => onDelete(task.id)} style={trk.delBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={trk.delTxt}>×</Text>
          </TouchableOpacity>
        </View>
        <View style={[trk.countdownBadge, isOverdue && trk.countdownOverdue, !countdown && trk.countdownEmpty]}>
          <Text style={[trk.countdownTxt, isOverdue && { color: '#fff' }, !countdown && { color: C.faint }]}>
            {countdown ? `⏱ ${countdown}` : '⏱ No due date set'}
          </Text>
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── TaskTracker ──────────────────────────────────────────────────────────────
function TaskTracker({ tasks, onToggle, onAdd, onDelete }) {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [timeSensitive, setTimeSensitive] = useState(false);

  const fmtDue = (dateStr) => {
    if (!dateStr) return null;
    const days = daysUntil(dateStr);
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    if (days < 0) return 'Overdue';
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const handleAdd = async () => {
    if (!title.trim()) return;
    await onAdd({ title: title.trim(), dueDate: dueDate || null, timeSensitive });
    setTitle(''); setDueDate(''); setTimeSensitive(false); setShowAdd(false);
  };

  const urgentTasks = tasks.filter(t => t.timeSensitive && !t.completed);
  const regularTasks = tasks.filter(t => !t.timeSensitive || t.completed);

  return (
    <View style={[trk.card, { borderWidth: 1, borderColor: C.border }]}>
      <View style={trk.header}>
        <Text style={trk.title}>📋 Tracking</Text>
        <TouchableOpacity onPress={() => setShowAdd(v => !v)}>
          <Text style={trk.addTxt}>+ Add Item</Text>
        </TouchableOpacity>
      </View>

      {showAdd && (
        <View style={trk.addForm}>
          <TextInput style={trk.input} placeholder="Task title..." value={title}
            onChangeText={setTitle} placeholderTextColor={C.faint} />
          <MiniCalendarPicker value={dueDate} onChange={v => setDueDate(v || '')} />
          <TouchableOpacity style={trk.tsRow} onPress={() => setTimeSensitive(v => !v)} activeOpacity={0.7}>
            <View style={[trk.checkbox, timeSensitive && trk.checkboxOn]}>
              {timeSensitive && <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>✓</Text>}
            </View>
            <Text style={[trk.tsLabel, timeSensitive && { color: '#EF4444' }]}>⚡ Time Sensitive</Text>
          </TouchableOpacity>
          <TouchableOpacity style={trk.saveBtn} onPress={handleAdd}>
            <Text style={trk.saveTxt}>Add Task</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Time-sensitive tasks at top */}
      {urgentTasks.length > 0 && (
        <View style={trk.urgentSection}>
          <Text style={trk.sectionLabel}>⚡ URGENT</Text>
          {urgentTasks.map(task => (
            <TimeSensitiveTask key={task.id} task={task} onToggle={onToggle} onDelete={onDelete} />
          ))}
        </View>
      )}

      {/* Regular tasks */}
      {regularTasks.length > 0 && (
        <View style={regularTasks.length > 0 && urgentTasks.length > 0 ? trk.regularSection : {}}>
          {urgentTasks.length > 0 && <Text style={[trk.sectionLabel, { color: C.muted }]}>TASKS</Text>}
          {regularTasks.map(task => {
            const dueLbl = fmtDue(task.dueDate);
            return (
              <TouchableOpacity key={task.id} style={trk.row}
                onPress={() => onToggle(task.id, task.completed)} activeOpacity={0.7}>
                <Text style={[trk.taskTitle, task.completed && trk.taskDone]} numberOfLines={1}>
                  {task.title}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {dueLbl && (
                    <View style={[trk.dueBadge, task.completed && trk.dueBadgeDone]}>
                      <Text style={[trk.dueTxt, task.completed && trk.dueTxtDone]}>{dueLbl}</Text>
                    </View>
                  )}
                  <TouchableOpacity onPress={() => onDelete(task.id)} style={trk.delBtn}>
                    <Text style={trk.delTxt}>×</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {tasks.length === 0 && !showAdd && (
        <Text style={trk.empty}>No tasks yet. Tap "+ Add Item" to start.</Text>
      )}
    </View>
  );
}

// ─── AddBillModal ─────────────────────────────────────────────────────────────
function AddBillModal({ visible, onClose, onSave, isMobile }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState('bills');
  const [icon, setIcon] = useState('');

  const CATS = ['bills','income','reminder','personal','wireless','other'];

  const handleSave = async () => {
    if (!name.trim() || !dueDate.trim()) return;
    await onSave({ name: name.trim(), amount: parseFloat(amount) || 0, dueDate: dueDate.trim(), category, icon: icon || null });
    setName(''); setAmount(''); setDueDate(''); setCategory('bills'); setIcon('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[mds.overlay, isMobile && mds.overlayMobile]}>
        <View style={[mds.box, isMobile && mds.boxMobile]}>
          <Text style={mds.title}>Add Bill / Event</Text>

          <Text style={mds.label}>Name</Text>
          <TextInput style={mds.input} placeholder="e.g. Electricity Bill" value={name}
            onChangeText={setName} placeholderTextColor={C.faint} />

          <Text style={mds.label}>Amount ($)</Text>
          <TextInput style={mds.input} placeholder="0.00" value={amount}
            onChangeText={setAmount} keyboardType="decimal-pad" placeholderTextColor={C.faint} />

          <Text style={mds.label}>Due Date (YYYY-MM-DD)</Text>
          <TextInput style={mds.input} placeholder="2024-05-15" value={dueDate}
            onChangeText={setDueDate} placeholderTextColor={C.faint} />

          <Text style={mds.label}>Category</Text>
          <View style={mds.catRow}>
            {CATS.map(cat => (
              <TouchableOpacity key={cat}
                style={[mds.catBtn, category === cat && { backgroundColor: CAT_COLOR[cat], borderColor: CAT_COLOR[cat] }]}
                onPress={() => setCategory(cat)}>
                <Text style={[mds.catTxt, category === cat && { color: '#fff' }]}>
                  {cat.charAt(0).toUpperCase() + cat.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={mds.btnRow}>
            <TouchableOpacity style={mds.cancelBtn} onPress={onClose}>
              <Text style={mds.cancelTxt}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={mds.saveBtn} onPress={handleSave}>
              <Text style={mds.saveTxt}>Add</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── DashboardScreen ──────────────────────────────────────────────────────────
export default function DashboardScreen() {
  const { accounts, categories, accountReports, bills, tasks, timeSensitiveAlerts, courtTickets, darsHistory, addTask, toggleTask, deleteTask, userName, projectedIncome, saveProjectedIncome, projectedExpenses, saveProjectedExpenses, deferredItems, saveDeferredItems, billPayments, saveBillPayments, creditSchedule, saveCreditSchedule, updateBankBalance, plaidLinkedIds, plaidBalances, plaidAccountMappings, plaidNeedsSelection } = useApp();
  const { syncBalances, openLink } = usePlaidLink();
  const [plaidPicker, setPlaidPicker] = useState({ accountId: null, accounts: [], loading: false, error: '' });
  const [syncingBalances, setSyncingBalances] = useState(false);
  const [bankSyncMessage, setBankSyncMessage] = useState('');
  const [bankSyncFailed, setBankSyncFailed] = useState(false);
  const bankSyncInFlight = useRef(false);

  const refreshBankBalances = useCallback(async (quiet = false) => {
    if (bankSyncInFlight.current || !plaidLinkedIds?.size) return;
    bankSyncInFlight.current = true;
    setSyncingBalances(true);
    if (!quiet) {
      setBankSyncMessage('');
      setBankSyncFailed(false);
    }
    try {
      const result = await syncBalances();
      setBankSyncFailed(false);
      const reconnectCount = Array.isArray(result.needs_reconnect) ? result.needs_reconnect.length : 0;
      const selectionCount = Array.isArray(result.needs_selection) ? result.needs_selection.length : 0;
      const rateLimitedCount = Array.isArray(result.rate_limited) ? result.rate_limited.length : 0;
      setBankSyncMessage(rateLimitedCount > 0
        ? `Plaid is temporarily limiting live balance requests for ${rateLimitedCount} account${rateLimitedCount === 1 ? '' : 's'}. Wait a moment, then refresh.`
        : selectionCount > 0
        ? `${result.synced} balance${result.synced === 1 ? '' : 's'} updated. Choose the correct linked account for ${selectionCount} account${selectionCount === 1 ? '' : 's'} below.`
        : reconnectCount > 0
        ? `${result.synced} balance${result.synced === 1 ? '' : 's'} updated. Reconnect ${reconnectCount} bank connection${reconnectCount === 1 ? '' : 's'} below.`
        : result.synced > 0
          ? `Updated ${result.synced} linked account${result.synced === 1 ? '' : 's'}.`
          : 'No linked balances were returned. Reconnect your bank and try again.');
    } catch (error) {
      setBankSyncFailed(!quiet);
      setBankSyncMessage(quiet ? '' : (error.message || 'Could not refresh balances. Try again.'));
    } finally {
      bankSyncInFlight.current = false;
      setSyncingBalances(false);
    }
  }, [syncBalances, plaidLinkedIds?.size]);

  const reconnectBankAccount = useCallback((accountId) => {
    openLink(accountId, async () => {
      setBankSyncFailed(false);
      setBankSyncMessage('Bank reconnected. Refreshing its balance…');
      await refreshBankBalances();
    }, { updateMode: true });
  }, [openLink, refreshBankBalances]);

  const choosePlaidAccount = useCallback(async (accountId) => {
    setPlaidPicker({ accountId, accounts: [], loading: true, error: '' });
    try {
      const response = await syncBalances({ listAccountsFor: accountId });
      setPlaidPicker({ accountId, accounts: response.accounts || [], loading: false, error: '' });
    } catch (error) {
      if (error.code === 'ITEM_LOGIN_REQUIRED') {
        setPlaidPicker({ accountId, accounts: [], loading: false, error: 'Reconnect this bank before choosing an account.' });
        reconnectBankAccount(accountId);
        return;
      }
      setPlaidPicker({ accountId, accounts: [], loading: false, error: error.message || 'Could not load bank accounts.' });
    }
  }, [syncBalances, reconnectBankAccount]);

  const selectPlaidAccount = useCallback(async (plaidAccountId) => {
    const accountId = plaidPicker.accountId;
    setPlaidPicker({ accountId, accounts: [], loading: true, error: '' });
    try {
      const result = await syncBalances({ accountId, plaidAccountId });
      setPlaidPicker({ accountId: null, accounts: [], loading: false, error: '' });
      setBankSyncFailed(false);
      const rateLimitedCount = Array.isArray(result.rate_limited) ? result.rate_limited.length : 0;
      setBankSyncMessage(rateLimitedCount > 0
        ? `Account selection saved. Plaid is temporarily limiting live balance requests for ${rateLimitedCount} account${rateLimitedCount === 1 ? '' : 's'}. Wait a moment, then refresh.`
        : `Account selection saved. Updated ${result.synced || 0} linked account${result.synced === 1 ? '' : 's'}.`);
    } catch (error) {
      setPlaidPicker(current => ({ ...current, loading: false, error: error.message || 'Could not save this account selection.' }));
    }
  }, [plaidPicker.accountId, syncBalances]);

  // Refresh Plaid balances on dashboard entry; the visible button lets the
  // user request another sync whenever a displayed balance looks out of date.
  useEffect(() => {
    if (plaidLinkedIds?.size) refreshBankBalances(true);
  }, [plaidLinkedIds?.size, refreshBankBalances]);
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  const isNarrow = width < 1100;
  const [payDeferModal, setPayDeferModal] = useState(null);
  const [payDeferDate, setPayDeferDate] = useState('');
  const [editingBankAccount, setEditingBankAccount] = useState(null);

  // Which month the calendar (and everything keyed to "this month") is
  // showing — shared with MonthlyBillsTracker so flipping months on the
  // calendar flips the monthly bills list to match, for planning ahead.
  const today = new Date();
  const [viewYr, setViewYr] = useState(today.getFullYear());
  const [viewMo, setViewMo] = useState(today.getMonth());

  const handleSaveBankBalance = async (accountId, values) => {
    await Promise.all(
      Object.entries(values).map(([fieldId, val]) => updateBankBalance(accountId, fieldId, val))
    );
  };

  // Shared with MonthlyBillsTracker so its bill chips can be dragged onto the calendar grid.
  const cellsRef = useRef([]);
  const [billDragOverStr, setBillDragOverStr] = useState(null);

  const handlePayDeferred = () => {
    if (!payDeferModal || !payDeferDate) return;
    const newDeferred = (deferredItems || []).filter(d => d.id !== payDeferModal.id);
    saveDeferredItems(newDeferred);
    const newExp = { ...(projectedExpenses || {}) };
    const raw = newExp[payDeferDate];
    const existing = Array.isArray(raw) ? raw : raw ? [raw] : [];
    newExp[payDeferDate] = [...existing, { amount: payDeferModal.amount, name: payDeferModal.name }];
    saveProjectedExpenses(newExp);
    setPayDeferModal(null);
    setPayDeferDate('');
  };

  const handleToggleBillPaid = useCallback((billId, yearMonth) => {
    const current = (billPayments || {})[yearMonth] || [];
    const updated = current.includes(billId)
      ? current.filter(id => id !== billId)
      : [...current, billId];
    saveBillPayments({ ...(billPayments || {}), [yearMonth]: updated });
  }, [billPayments, saveBillPayments]);

  // ── Account amounts due (from DAR) → Bills checklist ──
  // Each category account's latest known Amount Due / Due Date — populated
  // by its agent via accountReports, same data DARScreen.js's tiles show —
  // drives the Bills checklist and calendar placement below. An account with
  // a known due date is placed directly on that calendar day automatically;
  // one with an amount due but no known date (no agent wired up yet, or its
  // category has no Due Date field) falls into the unscheduled bucket for
  // manual dragging, same as the old flow. Keyed to the *viewed* month for
  // the scheduled/unscheduled split, though DAR itself only has one current
  // value per account (no per-month history the way the old DARS sheet did).
  const viewedYearMonth = useMemo(() => `${viewYr}-${String(viewMo + 1).padStart(2, '0')}`, [viewYr, viewMo]);
  const isCurrentRealMonth = viewYr === today.getFullYear() && viewMo === today.getMonth();

  const categoriesById = useMemo(() => {
    const map = {};
    (categories || []).forEach(c => { map[c.id] = c; });
    return map;
  }, [categories]);

  const creditAmountsDue = useMemo(() => {
    return (accounts || [])
      .filter(acc => acc.kind === 'category')
      .map(acc => {
        const due = getDuePayment(categoriesById[acc.categoryId], accountReports[acc.id]);
        if (!due || !due.amount || due.amount <= 0) return null;
        return { accountId: acc.id, name: acc.name, icon: acc.icon, amount: due.amount, dueDateStr: due.dueDateStr };
      })
      .filter(Boolean);
  }, [accounts, categoriesById, accountReports]);

  const scheduledThisMonth = (creditSchedule || {})[viewedYearMonth] || {};

  // No known due date and not yet manually scheduled — surfaced only while
  // viewing the real current month, so a stale pending amount doesn't linger
  // on months that have already passed or haven't happened yet.
  const unscheduledCreditBills = useMemo(() => {
    if (!isCurrentRealMonth) return [];
    return creditAmountsDue
      .filter(b => !b.dueDateStr && !scheduledThisMonth[b.accountId])
      .map(b => ({
        id: `credit_${b.accountId}_${viewedYearMonth}`, category: 'bills',
        accountId: b.accountId, name: b.name, icon: b.icon, amount: b.amount,
      }));
  }, [creditAmountsDue, scheduledThisMonth, viewedYearMonth, isCurrentRealMonth]);

  const scheduledCreditBills = useMemo(() => {
    const knownDate = creditAmountsDue
      .filter(b => b.dueDateStr && b.dueDateStr.startsWith(viewedYearMonth))
      .map(b => ({
        id: `credit_${b.accountId}_${viewedYearMonth}`,
        name: b.name, icon: b.icon, amount: b.amount, category: 'bills',
        dueDate: b.dueDateStr,
      }));
    const manuallyScheduled = creditAmountsDue
      .filter(b => !b.dueDateStr && scheduledThisMonth[b.accountId])
      .map(b => ({
        id: `credit_${b.accountId}_${viewedYearMonth}`,
        name: b.name, icon: b.icon, amount: b.amount, category: 'bills',
        dueDate: scheduledThisMonth[b.accountId],
      }));
    return [...knownDate, ...manuallyScheduled];
  }, [creditAmountsDue, scheduledThisMonth, viewedYearMonth]);

  // CalendarView only ever plots whatever's in its own `bills` prop onto the
  // day grid — scheduledCreditBills alone fed the separate Bills checklist
  // panel, so DAR-sourced due dates never actually showed up on the calendar
  // squares themselves. Merge them in so a known due date renders as a chip
  // on that day, same as a manually-added bill.
  const calendarBills = useMemo(() => [...(bills || []), ...scheduledCreditBills], [bills, scheduledCreditBills]);

  const handleScheduleCreditBill = useCallback((accountId, dateStr, amount, name) => {
    saveCreditSchedule({
      ...(creditSchedule || {}),
      [viewedYearMonth]: { ...(scheduledThisMonth || {}), [accountId]: dateStr },
    });
    const newExp = { ...(projectedExpenses || {}) };
    const raw = newExp[dateStr];
    const existing = Array.isArray(raw) ? raw : raw ? [raw] : [];
    newExp[dateStr] = [...existing, { amount, name }];
    saveProjectedExpenses(newExp);
  }, [creditSchedule, scheduledThisMonth, viewedYearMonth, projectedExpenses, saveProjectedExpenses, saveCreditSchedule]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const pad = isMobile ? 16 : 28;

  return (
    <ScrollView style={[s.screen, { userSelect: 'none' }]} contentContainerStyle={[s.content, { padding: pad, paddingBottom: 48 }]}>
      {/* Header */}
      <View style={[s.header, isMobile && s.headerMobile]}>
        <View style={{ flex: 1 }}>
          <Text style={[s.greeting, isMobile && s.greetingMobile]}>{greeting}, {userName} 👋</Text>
          {!isMobile && (
            <Text style={s.subGreeting}>Take control of your day. Review your finances and stay on track.</Text>
          )}
        </View>
        <View style={s.bell}>
          <Text style={s.bellTxt}>🔔</Text>
        </View>
      </View>

      {/* Body — row on wide desktop, stacked on narrow/mobile */}
      {isMobile ? (
        // ── Mobile: full mobile layout ──
        <View style={s.colStack}>
          <CalendarView bills={calendarBills} timeSensitiveAlerts={timeSensitiveAlerts} courtTickets={courtTickets} accounts={accounts} darsHistory={darsHistory} isMobile={true} projectedIncome={projectedIncome} saveProjectedIncome={saveProjectedIncome} projectedExpenses={projectedExpenses} saveProjectedExpenses={saveProjectedExpenses} deferredItems={deferredItems} saveDeferredItems={saveDeferredItems} cellsRef={cellsRef} billDragOverStr={billDragOverStr} yr={viewYr} mo={viewMo} setYr={setViewYr} setMo={setViewMo} />
          <MonthlyBillsTracker bills={bills} scheduledCreditBills={scheduledCreditBills} billPayments={billPayments || {}} onTogglePaid={handleToggleBillPaid} unscheduledCreditBills={unscheduledCreditBills} onScheduleCreditBill={handleScheduleCreditBill} cellsRef={cellsRef} onHoverChange={setBillDragOverStr} isMobile={isMobile} yr={viewYr} mo={viewMo} />
          <BanksPanel accounts={accounts} darsHistory={darsHistory} isMobile={true} onEditAccount={setEditingBankAccount} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} plaidAccountMappings={plaidAccountMappings} plaidNeedsSelection={plaidNeedsSelection} onSyncBalances={() => refreshBankBalances()} onRelinkAccount={reconnectBankAccount} onChoosePlaidAccount={choosePlaidAccount} syncingBalances={syncingBalances} syncMessage={bankSyncMessage} syncError={bankSyncFailed} />
          <DeferredPanel deferredItems={deferredItems} onPay={(item) => { setPayDeferModal(item); setPayDeferDate(''); }} />
          <TaskTracker tasks={tasks} onToggle={toggleTask} onAdd={addTask} onDelete={deleteTask} />
          <AccountSection title="Car" types={['car_lease','car_insurance']} accounts={accounts} darsHistory={darsHistory} isMobile={true} footerLabel="Total Car" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Phone" types={['phone']} accounts={accounts} darsHistory={darsHistory} isMobile={true} footerLabel="Total Phone" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Loans" types={['loan']} accounts={accounts} darsHistory={darsHistory} isMobile={true} footerLabel="Total Loans" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Credit Cards" types={['credit']} accounts={accounts} darsHistory={darsHistory} isMobile={true} footerLabel="Total Credit" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Other" types={['utility','subscription','other']} accounts={accounts} darsHistory={darsHistory} isMobile={true} footerLabel="Total Other" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <UpcomingBills bills={bills} />
        </View>
      ) : isNarrow ? (
        // ── Narrow desktop: calendar full-width on top, panels stacked below ──
        <View style={s.colStack}>
          <CalendarView bills={calendarBills} timeSensitiveAlerts={timeSensitiveAlerts} courtTickets={courtTickets} accounts={accounts} darsHistory={darsHistory} isMobile={false} projectedIncome={projectedIncome} saveProjectedIncome={saveProjectedIncome} projectedExpenses={projectedExpenses} saveProjectedExpenses={saveProjectedExpenses} deferredItems={deferredItems} saveDeferredItems={saveDeferredItems} cellsRef={cellsRef} billDragOverStr={billDragOverStr} yr={viewYr} mo={viewMo} setYr={setViewYr} setMo={setViewMo} />
          <TaskTracker tasks={tasks} onToggle={toggleTask} onAdd={addTask} onDelete={deleteTask} />
          <MonthlyBillsTracker bills={bills} scheduledCreditBills={scheduledCreditBills} billPayments={billPayments || {}} onTogglePaid={handleToggleBillPaid} unscheduledCreditBills={unscheduledCreditBills} onScheduleCreditBill={handleScheduleCreditBill} cellsRef={cellsRef} onHoverChange={setBillDragOverStr} isMobile={isMobile} yr={viewYr} mo={viewMo} />
          <BanksPanel accounts={accounts} darsHistory={darsHistory} isMobile={false} onEditAccount={setEditingBankAccount} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} plaidAccountMappings={plaidAccountMappings} plaidNeedsSelection={plaidNeedsSelection} onSyncBalances={() => refreshBankBalances()} onRelinkAccount={reconnectBankAccount} onChoosePlaidAccount={choosePlaidAccount} syncingBalances={syncingBalances} syncMessage={bankSyncMessage} syncError={bankSyncFailed} />
          <DeferredPanel deferredItems={deferredItems} onPay={(item) => { setPayDeferModal(item); setPayDeferDate(''); }} />
          <AccountSection title="Car" types={['car_lease','car_insurance']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Car" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Phone" types={['phone']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Phone" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Loans" types={['loan']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Loans" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Credit Cards" types={['credit']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Credit" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <AccountSection title="Other" types={['utility','subscription','other']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Other" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
          <UpcomingBills bills={bills} />
        </View>
      ) : (
        // ── Wide desktop: two-column side-by-side ──
        <View style={s.body}>
          <View style={s.left}>
            <CalendarView bills={calendarBills} timeSensitiveAlerts={timeSensitiveAlerts} courtTickets={courtTickets} accounts={accounts} darsHistory={darsHistory} isMobile={false} projectedIncome={projectedIncome} saveProjectedIncome={saveProjectedIncome} projectedExpenses={projectedExpenses} saveProjectedExpenses={saveProjectedExpenses} deferredItems={deferredItems} saveDeferredItems={saveDeferredItems} cellsRef={cellsRef} billDragOverStr={billDragOverStr} yr={viewYr} mo={viewMo} setYr={setViewYr} setMo={setViewMo} />
            <TaskTracker tasks={tasks} onToggle={toggleTask} onAdd={addTask} onDelete={deleteTask} />
          </View>
          <View style={s.right}>
            <MonthlyBillsTracker bills={bills} scheduledCreditBills={scheduledCreditBills} billPayments={billPayments || {}} onTogglePaid={handleToggleBillPaid} unscheduledCreditBills={unscheduledCreditBills} onScheduleCreditBill={handleScheduleCreditBill} cellsRef={cellsRef} onHoverChange={setBillDragOverStr} isMobile={isMobile} yr={viewYr} mo={viewMo} />
            <BanksPanel accounts={accounts} darsHistory={darsHistory} isMobile={false} onEditAccount={setEditingBankAccount} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} plaidAccountMappings={plaidAccountMappings} plaidNeedsSelection={plaidNeedsSelection} onSyncBalances={() => refreshBankBalances()} onRelinkAccount={reconnectBankAccount} onChoosePlaidAccount={choosePlaidAccount} syncingBalances={syncingBalances} syncMessage={bankSyncMessage} syncError={bankSyncFailed} />
            <DeferredPanel deferredItems={deferredItems} onPay={(item) => { setPayDeferModal(item); setPayDeferDate(''); }} />
            <AccountSection title="Car" types={['car_lease','car_insurance']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Car" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
            <AccountSection title="Phone" types={['phone']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Phone" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
            <AccountSection title="Loans" types={['loan']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Loans" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
            <AccountSection title="Credit Cards" types={['credit']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Credit" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
            <AccountSection title="Other" types={['utility','subscription','other']} accounts={accounts} darsHistory={darsHistory} isMobile={false} footerLabel="Total Other" footerColor={C.bills} plaidLinkedIds={plaidLinkedIds} plaidBalances={plaidBalances} />
            <UpcomingBills bills={bills} />
          </View>
        </View>
      )}

      {/* Pay deferred modal (dashboard level) */}
      <Modal visible={payDeferModal !== null} transparent animationType="fade" onRequestClose={() => setPayDeferModal(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' }}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setPayDeferModal(null)} />
          <View style={{ backgroundColor: '#fff', borderRadius: 16, padding: 20, width: 300, shadowColor: '#000', shadowOffset:{width:0,height:4}, shadowOpacity: 0.15, shadowRadius: 16, elevation: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: C.text, marginBottom: 4 }}>Schedule Payment</Text>
            <Text style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>{payDeferModal?.name} — ${parseFloat(payDeferModal?.amount || 0).toFixed(2)}</Text>
            <TextInput style={{ borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: C.text, backgroundColor: '#FAFAFA' }}
              value={payDeferDate} onChangeText={setPayDeferDate}
              placeholder="Payment date (YYYY-MM-DD)" placeholderTextColor={C.faint} autoFocus />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity style={{ flex: 1, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 10, alignItems: 'center' }} onPress={() => setPayDeferModal(null)}>
                <Text style={{ fontSize: 14, color: C.muted, fontWeight: '500' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={{ flex: 1, backgroundColor: C.primary, borderRadius: 10, paddingVertical: 10, alignItems: 'center' }} onPress={handlePayDeferred}>
                <Text style={{ fontSize: 14, color: '#fff', fontWeight: '700' }}>Schedule</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Bank balance quick-edit modal */}
      <BankBalanceModal
        account={editingBankAccount}
        darsHistory={darsHistory}
        onClose={() => setEditingBankAccount(null)}
        onSave={handleSaveBankBalance}
      />
      <PlaidAccountPicker
        visible={!!plaidPicker.accountId}
        accountName={accounts.find(account => account.id === plaidPicker.accountId)?.name}
        accounts={plaidPicker.accounts}
        appAccounts={{ currentAccountId: plaidPicker.accountId, items: accounts }}
        loading={plaidPicker.loading}
        error={plaidPicker.error}
        onSelect={selectPlaidAccount}
        onClose={() => setPlaidPicker({ accountId: null, accounts: [], loading: false, error: '' })}
      />

    </ScrollView>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  content: {},
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 },
  headerMobile: { marginBottom: 16 },
  greeting: { fontSize: 26, fontWeight: '700', color: C.text },
  greetingMobile: { fontSize: 20 },
  subGreeting: { fontSize: 14, color: C.muted, marginTop: 4 },
  bell: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  bellTxt: { fontSize: 17 },
  body: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' },
  left: { flex: 1, gap: 20 },
  right: { width: 320, gap: 20 },
  colStack: { gap: 16 },
});

const cal = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, shadowColor: '#000', shadowOffset: {width:0,height:2}, shadowOpacity: 0.06, shadowRadius: 10, elevation: 2 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: 20, fontWeight: '700', color: C.text },
  titleMobile: { fontSize: 17 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  todayBtn: { borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 },
  todayTxt: { fontSize: 13, color: C.text, fontWeight: '500' },
  navBtn: { width: 30, height: 30, borderWidth: 1, borderColor: C.border, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  navTxt: { fontSize: 18, color: C.text, lineHeight: 22 },
  addBtn: { backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  addTxt: { fontSize: 13, color: '#fff', fontWeight: '600' },
  dayRow: { flexDirection: 'row', marginBottom: 2 },
  dayHead: { flex: 1, alignItems: 'center', paddingVertical: 5 },
  dayHeadTxt: { fontSize: 11, fontWeight: '600', color: C.faint, letterSpacing: 0.4 },
  week: { flexDirection: 'row' },
  cell: { flex: 1, minHeight: 150, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 6, paddingHorizontal: 5, paddingBottom: 6 },
  cellMobile: { minHeight: 52 },
  cellToday: { borderTopWidth: 2, borderTopColor: C.primary },
  cellDrop: { backgroundColor: C.primaryLight, borderTopWidth: 2, borderTopColor: C.primary },
  dayNum: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  dayTxt: { fontSize: 14, fontWeight: '600', color: C.text },
  dayTxtMobile: { fontSize: 12 },
  dayMuted: { color: C.faint },
  dayTxtToday: { color: C.primary, fontWeight: '700' },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.primary, marginLeft: 3 },
  chip: { borderRadius: 5, paddingHorizontal: 5, paddingVertical: 3, marginBottom: 3 },
  timeChip: { backgroundColor: '#FEE2E2' },
  timeChipName: { color: '#B91C1C', fontSize: 11, fontWeight: '700', lineHeight: 14 },
  mobileTimeLabel: { color: '#B91C1C', fontSize: 7, fontWeight: '700', lineHeight: 9, marginTop: 1 },
  courtChip: { backgroundColor: '#EDE9FE' },
  courtChipName: { color: '#6D28D9', fontSize: 11, fontWeight: '700', lineHeight: 14 },
  mobileCourtLabel: { color: '#6D28D9', fontSize: 7, fontWeight: '700', lineHeight: 9, marginTop: 1 },
  chipName: { fontSize: 12, fontWeight: '600', lineHeight: 15 },
  chipAmt: { fontSize: 12, fontWeight: '500', lineHeight: 15 },
  overflow: { fontSize: 11, color: C.faint },
  projBal: { marginLeft: 'auto', fontSize: 11, fontWeight: '700' },
  chipInsuf: { borderWidth: 1, borderColor: C.bills },
  warnTxt: { fontSize: 10, color: C.bills },
  bagToken: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCFCE7', cursor: 'grab', zIndex: 100, elevation: 5 },
  bagTokenExpense: { backgroundColor: '#FEE2E2' },
  bagTokenLoan: { backgroundColor: '#EDE9FE' },
  bagDragging: { opacity: 0.9, shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.25, shadowRadius: 12, elevation: 20, cursor: 'grabbing', zIndex: 9999 },
  bagEmoji: { fontSize: 18 },
  ctxMenu: { position: 'absolute', backgroundColor: '#fff', borderRadius: 10, padding: 4, shadowColor: '#000', shadowOffset: {width:0,height:4}, shadowOpacity: 0.18, shadowRadius: 12, elevation: 12, minWidth: 180, zIndex: 9999 },
  ctxItem: { paddingHorizontal: 14, paddingVertical: 10 },
  ctxItemTxt: { fontSize: 14, color: C.text, fontWeight: '500' },
  checkbox: { width: 20, height: 20, borderRadius: 5, borderWidth: 2, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: '#EF4444', borderColor: '#EF4444' },
  incOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  incBox: { backgroundColor: '#fff', borderRadius: 16, padding: 20, width: 280, shadowColor: '#000', shadowOffset: {width:0,height:4}, shadowOpacity: 0.15, shadowRadius: 16, elevation: 8 },
  incTitle: { fontSize: 16, fontWeight: '700', color: C.text, marginBottom: 2 },
  incDate: { fontSize: 12, color: C.muted, marginBottom: 12 },
  incInput: { borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16, color: C.text, backgroundColor: '#FAFAFA' },
  incBtns: { flexDirection: 'row', gap: 10, marginTop: 14 },
  incCancel: { flex: 1, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  incCancelTxt: { fontSize: 14, color: C.muted, fontWeight: '500' },
  incSave: { flex: 1, backgroundColor: C.income, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  incSaveTxt: { fontSize: 14, color: '#fff', fontWeight: '700' },
  dotRow: { flexDirection: 'row', gap: 2, marginTop: 2 },
  eventDot: { width: 5, height: 5, borderRadius: 3 },
  timeEventDot: { backgroundColor: '#EF4444' },
  courtEventDot: { backgroundColor: '#7C3AED' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  legendMobile: { gap: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendTxt: { fontSize: 11, color: C.muted },
});

const mbt = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 3 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: '700', color: C.text },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  paidCount: { fontSize: 12, color: C.muted, fontWeight: '500' },
  paidAmt: { fontSize: 12, color: C.primary, fontWeight: '600' },
  empty: { fontSize: 13, color: C.faint, textAlign: 'center', paddingVertical: 8 },
  todayLine: { flexDirection: 'row', alignItems: 'center', marginVertical: 8 },
  todayBar: { flex: 1, height: 2, backgroundColor: C.primary + '50' },
  todayTxt: { fontSize: 10, fontWeight: '800', color: C.primary, marginHorizontal: 8, letterSpacing: 1.2 },
  billRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderRadius: 10, marginBottom: 1 },
  billRowOverdue: { backgroundColor: '#FEF2F2' },
  billRowPaid: { opacity: 0.55 },
  billRowMain: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  billRowUnscheduled: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, cursor: 'grab' },
  billRowDragging: { opacity: 0.9, shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.25, shadowRadius: 12, elevation: 20, cursor: 'grabbing', zIndex: 9999 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: C.border, alignItems: 'center', justifyContent: 'center', marginRight: 12, flexShrink: 0 },
  checkboxDone: { backgroundColor: C.income, borderColor: C.income },
  checkboxOverdue: { borderColor: C.bills },
  checkmark: { color: '#fff', fontSize: 13, fontWeight: '700', lineHeight: 14 },
  billInfo: { flex: 1 },
  billName: { fontSize: 14, fontWeight: '600', color: C.text },
  billNameDone: { textDecorationLine: 'line-through', color: C.muted },
  billNameOverdue: { color: C.bills },
  billDue: { fontSize: 11, color: C.faint, marginTop: 1 },
  billAmt: { fontSize: 14, fontWeight: '700', marginLeft: 8 },
});

const pnl = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, shadowColor: '#000', shadowOffset: {width:0,height:2}, shadowOpacity: 0.06, shadowRadius: 10, elevation: 2 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: 17, fontWeight: '700', color: C.text },
  syncBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.primaryLight },
  syncTxt: { fontSize: 11, color: C.primary, fontWeight: '700' },
  syncMessage: { fontSize: 11, color: C.muted, marginTop: 8 },
  reconnectTxt: { fontSize: 11, color: C.primary, fontWeight: '700', marginTop: 3 },
  viewAll: { fontSize: 13, color: C.primary, fontWeight: '500' },
  empty: { fontSize: 13, color: C.faint, textAlign: 'center', paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', gap: 12 },
  rowMobile: { paddingVertical: 8 },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  iconTxt: { fontSize: 19 },
  info: { flex: 1 },
  acctName: { fontSize: 14, fontWeight: '600', color: C.text },
  acctSub: { fontSize: 11, color: C.faint, marginTop: 1 },
  balance: { fontSize: 18, fontWeight: '700', color: C.text, marginTop: 3 },
  balanceNeg: { color: C.bills },
  balanceLabel: { fontSize: 11, color: C.faint },
  totalFooter: { paddingTop: 12, borderTopWidth: 1, borderTopColor: '#F3F4F6', marginTop: 4 },
  nwLabel: { fontSize: 12, color: C.muted, fontWeight: '500' },
  nwValue: { fontSize: 18, fontWeight: '700', color: C.text, marginTop: 3 },
});

const up = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, shadowColor: '#000', shadowOffset: {width:0,height:2}, shadowOpacity: 0.06, shadowRadius: 10, elevation: 2 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: 17, fontWeight: '700', color: C.text },
  viewAll: { fontSize: 13, color: C.primary, fontWeight: '500' },
  empty: { fontSize: 13, color: C.faint, textAlign: 'center', paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  iconTxt: { fontSize: 17 },
  info: { flex: 1 },
  name: { fontSize: 13, fontWeight: '600', color: C.text },
  due: { fontSize: 11, color: C.faint, marginTop: 2 },
  amount: { fontSize: 14, fontWeight: '700' },
});

const trk = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, shadowColor: '#000', shadowOffset: {width:0,height:2}, shadowOpacity: 0.06, shadowRadius: 10, elevation: 2 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 17, fontWeight: '700', color: C.text },
  addTxt: { fontSize: 13, color: C.primary, fontWeight: '600' },
  addForm: { backgroundColor: '#F9FAFB', borderRadius: 10, padding: 12, marginBottom: 10, gap: 8 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: C.text },
  tsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tsLabel: { fontSize: 13, color: C.muted, fontWeight: '600' },
  checkbox: { width: 20, height: 20, borderRadius: 5, borderWidth: 2, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: '#EF4444', borderColor: '#EF4444' },
  saveBtn: { backgroundColor: C.primary, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  saveTxt: { color: '#fff', fontWeight: '600', fontSize: 14 },
  empty: { fontSize: 13, color: C.faint, textAlign: 'center', paddingVertical: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', gap: 10 },
  taskTitle: { flex: 1, fontSize: 14, color: C.text, fontWeight: '500' },
  taskDone: { textDecorationLine: 'line-through', color: C.faint },
  dueBadge: { backgroundColor: '#EEF2FF', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  dueBadgeDone: { backgroundColor: '#F3F4F6' },
  dueTxt: { fontSize: 11, color: C.primary, fontWeight: '600' },
  dueTxtDone: { color: C.faint },
  delBtn: { padding: 4 },
  delTxt: { fontSize: 18, color: C.faint, lineHeight: 20 },
  urgentSection: { marginBottom: 10 },
  regularSection: { borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingTop: 10, marginTop: 4 },
  sectionLabel: { fontSize: 10, fontWeight: '800', color: '#EF4444', letterSpacing: 1, marginBottom: 8 },
  urgentBox: { backgroundColor: '#FEE2E2', borderWidth: 2, borderColor: '#EF4444', borderRadius: 12, padding: 12, marginBottom: 8 },
  urgentBoxOverdue: { backgroundColor: '#FECACA' },
  urgentTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: C.text },
  countdownBadge: { backgroundColor: '#FEE2E2', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, marginTop: 6, alignSelf: 'flex-start' },
  countdownOverdue: { backgroundColor: '#EF4444' },
  countdownEmpty: { backgroundColor: '#F3F4F6' },
  countdownTxt: { fontSize: 12, fontWeight: '700', color: '#EF4444' },
});

const dfr = StyleSheet.create({
  box: { backgroundColor: '#1F2937', borderRadius: 12, padding: 12, width: 130, borderWidth: 1.5, borderColor: '#EF4444' },
  marker: { fontSize: 8, fontWeight: '800', color: '#EF4444', letterSpacing: 1.5, marginBottom: 4 },
  name: { fontSize: 13, fontWeight: '600', color: '#fff', marginBottom: 4 },
  amt: { fontSize: 15, fontWeight: '700', color: '#EF4444' },
  until: { fontSize: 10, color: '#9CA3AF', marginTop: 3 },
  tapHint: { fontSize: 9, color: '#6B7280', marginTop: 6, textAlign: 'right' },
});

const mds = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  overlayMobile: { justifyContent: 'flex-end' },
  box: { backgroundColor: C.card, borderRadius: 20, padding: 24, width: 420, maxWidth: '92%' },
  boxMobile: { width: '100%', maxWidth: '100%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingBottom: 36 },
  title: { fontSize: 19, fontWeight: '700', color: C.text, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '600', color: C.muted, marginBottom: 6, marginTop: 12 },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: C.text, backgroundColor: '#FAFAFA' },
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catBtn: { borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingHorizontal: 13, paddingVertical: 6 },
  catTxt: { fontSize: 13, color: C.muted, fontWeight: '500' },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 20 },
  cancelBtn: { flex: 1, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  cancelTxt: { fontSize: 15, color: C.muted, fontWeight: '500' },
  saveBtn: { flex: 1, backgroundColor: C.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  saveTxt: { fontSize: 15, color: '#fff', fontWeight: '600' },
  pickerRow: { borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, marginTop: 8 },
  pickerName: { color: C.text, fontSize: 15, fontWeight: '700' },
});

const mcp = StyleSheet.create({
  box: {
    position: 'absolute', top: '50%', left: '50%',
    transform: [{ translateX: -160 }, { translateY: -220 }],
    width: 320, backgroundColor: C.card, borderRadius: 16,
    padding: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15, shadowRadius: 16, elevation: 10,
  },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  navBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: C.bg },
  navTxt: { fontSize: 20, color: C.primary, fontWeight: '700', lineHeight: 24 },
  monthLbl: { fontSize: 15, fontWeight: '700', color: C.text },
  dayRow: { flexDirection: 'row', marginBottom: 4 },
  dayHdr: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '600', color: C.faint },
  week: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 6, margin: 1 },
  cellSel: { backgroundColor: C.primary },
  cellToday: { backgroundColor: C.primaryLight },
  cellTxt: { fontSize: 13, color: C.text },
  cellTxtSel: { color: '#fff', fontWeight: '700' },
});
