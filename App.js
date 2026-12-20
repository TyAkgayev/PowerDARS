import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, StyleSheet, useWindowDimensions, Image, Text } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { AppProvider, useApp } from './src/context/AppContext';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import Sidebar from './src/components/Sidebar';
import AccountMenu from './src/components/AccountMenu';
import BottomTabBar from './src/components/BottomTabBar';
import DashboardScreen from './src/screens/DashboardScreen';
import AccountsScreen from './src/screens/AccountsScreen';
import CarScreen from './src/screens/CarScreen';
import RNScreen from './src/screens/RNScreen';
import TimeScreen from './src/screens/TimeScreen';
import WorkScreen from './src/screens/WorkScreen';
import SpendingScreen from './src/screens/SpendingScreen';
import AgentsScreen from './src/screens/AgentsScreen';
import LoginScreen from './src/screens/LoginScreen';
import { usePlaidLink } from './src/hooks/usePlaidLink';
import { listenForForegroundMessages } from './src/utils/pushNotifications';

function MainApp() {
  const { currentScreen, setCurrentScreen, loading } = useApp();
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  const { isOAuthReturn, completeOAuthReturn, syncBalances } = usePlaidLink();
  const [oauthHandoff, setOauthHandoff] = useState(isOAuthReturn);
  const [oauthError, setOauthError] = useState('');

  useEffect(() => {
    listenForForegroundMessages();
  }, []);

  useEffect(() => {
    if (isOAuthReturn) {
      completeOAuthReturn(async () => {
        setOauthError('');
        setCurrentScreen('accounts');
        try {
          await syncBalances();
          setOauthHandoff(false);
        } catch (error) {
          setOauthError(error.message || 'Bank connected, but balances could not refresh.');
        } finally {
          if (typeof window !== 'undefined') window.history.replaceState({}, '', window.location.pathname);
        }
      }, () => {
        if (typeof window !== 'undefined') window.history.replaceState({}, '', window.location.pathname);
        setOauthHandoff(false);
        setCurrentScreen('accounts');
      });
    }
  }, []);

  if (oauthHandoff) {
    return (
      <View style={styles.oauthHandoff}>
        <StatusBar style="dark" />
        <Image source={require('./assets/logo.png')} style={styles.loadingLogo} resizeMode="contain" />
        {oauthError ? (
          <>
            <Text style={styles.oauthTitle}>Bank sign-in returned</Text>
            <Text style={styles.oauthMessage}>{oauthError}</Text>
            <Text style={styles.oauthMessage}>You can return to Accounts and try refreshing again.</Text>
            <Text onPress={() => setOauthHandoff(false)} style={styles.oauthAction}>Continue to Accounts</Text>
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color="#4361EE" style={{ marginTop: 24 }} />
            <Text style={styles.oauthTitle}>Finishing bank sign-in…</Text>
            <Text style={styles.oauthMessage}>Keep PowerSync open while Plaid completes the handoff.</Text>
          </>
        )}
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.loading}>
        <Image source={require('./assets/logo.png')} style={styles.loadingLogo} resizeMode="contain" />
        <ActivityIndicator size="large" color="#4361EE" style={{ marginTop: 20 }} />
      </View>
    );
  }

  const renderScreen = () => {
    switch (currentScreen) {
      case 'accounts': return <AccountsScreen />;
      case 'car':      return <CarScreen />;
      case 'rn':       return <RNScreen />;
      case 'time':     return <TimeScreen />;
      case 'work':     return <WorkScreen />;
      case 'spending': return <SpendingScreen />;
      case 'agents':   return <AgentsScreen />;
      default:         return <DashboardScreen />;
    }
  };

  return (
    <View style={[styles.app, isMobile && styles.appMobile]}>
      <StatusBar style="dark" />

      {/* Desktop: sidebar on the left */}
      {!isMobile && (
        <Sidebar currentScreen={currentScreen} onNavigate={setCurrentScreen} />
      )}

      {/* Main content */}
      <View style={[styles.main, isMobile && styles.mainMobile]}>
        {renderScreen()}
      </View>

      <AccountMenu />

      {/* Mobile: bottom tab bar */}
      {isMobile && (
        <BottomTabBar currentScreen={currentScreen} onNavigate={setCurrentScreen} />
      )}
    </View>
  );
}

function Gate() {
  const { user, authLoading } = useAuth();

  if (authLoading) {
    return (
      <View style={styles.loading}>
        <Image source={require('./assets/logo.png')} style={styles.loadingLogo} resizeMode="contain" />
        <ActivityIndicator size="large" color="#4361EE" style={{ marginTop: 20 }} />
      </View>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return (
    <AppProvider>
      <MainApp />
    </AppProvider>
  );
}

export default function App() {
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const style = document.createElement('style');
      style.id = 'powerdars-no-select';
      style.textContent = [
        '* { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }',
        'input, textarea { -webkit-user-select: text !important; user-select: text !important; }',
      ].join('\n');
      document.head.appendChild(style);
      return () => document.getElementById('powerdars-no-select')?.remove();
    }
  }, []);
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#F0F4FF',
    height: '100%',
  },
  appMobile: {
    flexDirection: 'column',
  },
  main: {
    flex: 1,
    overflow: 'hidden',
  },
  mainMobile: { paddingTop: 40 },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0F4FF',
  },
  loadingLogo: { width: 240, height: 160 },
  oauthHandoff: { flex: 1, backgroundColor: '#F0F4FF', alignItems: 'center', justifyContent: 'center', padding: 32 },
  oauthTitle: { marginTop: 20, fontSize: 20, fontWeight: '700', color: '#1F2937', textAlign: 'center' },
  oauthMessage: { marginTop: 10, fontSize: 15, color: '#6B7280', textAlign: 'center', lineHeight: 22 },
  oauthAction: { marginTop: 22, fontSize: 16, fontWeight: '700', color: '#4361EE' },
});
