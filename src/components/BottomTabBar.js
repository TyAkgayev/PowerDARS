import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform, ScrollView, Image } from 'react-native';

const NAV = [
  { id: 'dashboard', label: 'Dash',     icon: '🏠', image: require('../../assets/navigation/dashboard.jpg') },
  { id: 'accounts',  label: 'Accounts', icon: '🏦', image: require('../../assets/navigation/accounts.jpg') },
  { id: 'car',       label: 'Car',      icon: '🚗', image: require('../../assets/navigation/car.jpg') },
  { id: 'time',      label: 'Time',     icon: '⏳', image: require('../../assets/navigation/time.jpg') },
  { id: 'work',      label: 'Work',     icon: '💼', image: require('../../assets/navigation/work.jpg') },
  { id: 'spending',  label: 'Spend',    icon: '💳', image: require('../../assets/navigation/spending.jpg') },
  { id: 'agents',    label: 'Swarm',    icon: '🤖', image: require('../../assets/navigation/swarm.jpg') },
  { id: 'rn',        label: 'RN',       icon: '🏥', image: require('../../assets/navigation/rn.jpg') },
];

export default function BottomTabBar({ currentScreen, onNavigate }) {
  const scrollRef = useRef(null);
  const [barWidth, setBarWidth] = useState(0);

  useEffect(() => {
    if (!barWidth) return;
    const index = NAV.findIndex(item => item.id === currentScreen);
    if (index >= 0) {
      scrollRef.current?.scrollTo({ x: Math.max(0, index * 72 - (barWidth - 72) / 2), animated: true });
    }
  }, [currentScreen, barWidth]);

  return (
    <View style={styles.bar} onLayout={event => setBarWidth(event.nativeEvent.layout.width)}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
        contentContainerStyle={styles.tabs}
      >
      {NAV.map(item => {
        const active = currentScreen === item.id;
        return (
          <TouchableOpacity
            key={item.id}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            style={styles.tab}
            onPress={() => onNavigate(item.id)}
            activeOpacity={0.7}
          >
            {item.image ? <Image source={item.image} style={styles.tabImage} resizeMode="contain" /> : <Text style={[styles.icon, active && styles.iconActive]}>{item.icon}</Text>}
            <Text style={[styles.label, active && styles.labelActive]}>{item.label}</Text>
            {active && <View style={styles.activeDot} />}
          </TouchableOpacity>
        );
      })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexShrink: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingBottom: Platform.OS === 'ios' ? 28 : 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 10,
  },
  scroll: { flexGrow: 0 },
  tabs: { paddingTop: 10, minWidth: '100%' },
  tab: {
    width: 72,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  icon: { fontSize: 22, color: '#9CA3AF' },
  tabImage: { width: 27, height: 27, borderRadius: 6 },
  iconActive: { color: '#4361EE' },
  label: { fontSize: 11, color: '#9CA3AF', fontWeight: '500' },
  labelActive: { color: '#4361EE', fontWeight: '700' },
  activeDot: {
    position: 'absolute',
    top: -10,
    width: 28,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#4361EE',
  },
});
