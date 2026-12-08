import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  loadStorage,
  removeStorage,
  overlap,
  HOLD_DURATION,
  isHeld
} from '../utils/helpers';
import { DONE_LABEL } from '../constants';
import { supabase, supabaseConfigError } from '../lib/supabase';

const AppContext = createContext(null);

const toListing = (row, profiles) => {
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  return {
    id: row.id,
    ownerId: row.owner_id,
    owner: profileById.get(row.owner_id)?.email || '',
    type: row.type,
    title: row.title,
    desc: row.description,
    category: row.category,
    price: row.price,
    want: row.want,
    cond: row.condition,
    place: row.place,
    course: row.course,
    bundle: row.bundle,
    photos: row.photos || [],
    status: row.status,
    partner: profileById.get(row.partner_id)?.email || '',
    reservedFor: profileById.get(row.reserved_for)?.email || '',
    reservedUntil: row.reserved_until ? new Date(row.reserved_until).getTime() : 0,
    swapWith: row.swap_with,
    claims: [],
    t: new Date(row.created_at).getTime()
  };
};

const toRating = (row, profiles) => {
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  return {
    id: row.id,
    listingId: row.listing_id,
    from: profileById.get(row.reviewer_id)?.email || '',
    to: profileById.get(row.reviewee_id)?.email || '',
    stars: row.stars,
    text: row.text,
    t: new Date(row.created_at).getTime()
  };
};

const toMessage = (row, profiles) => {
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const deletedFor = (row.deleted_for || [])
    .map((id) => profileById.get(id)?.email)
    .filter(Boolean);
  return {
    ...row.payload,
    id: row.id,
    from: profileById.get(row.sender_id)?.email || '',
    t: new Date(row.created_at).getTime(),
    text: row.deleted_for_everyone ? '' : row.text,
    deleted: row.deleted_for_everyone,
    delFor: deletedFor
  };
};

export function AppProvider({ children }) {
  const [toastMsg, setToastMsg] = useState('');
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [appError, setAppError] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [listings, setListings] = useState([]);
  const [convos, setConvosState] = useState([]);
  const [ratings, setRatings] = useState([]);
  const [blocks, setBlocks] = useState([]);
  const [saved, setSaved] = useState([]);
  const [searches, setSearches] = useState([]);
  const [notifs, setNotifs] = useState([]);
  const [groups, setGroups] = useState([]);
  const [groupInvites, setGroupInvites] = useState([]);
  const [typing, setTyping] = useState(() => loadStorage('cs_typing', {}));
  const convosRef = useRef([]);
  const profileRef = useRef([]);
  const dataOwnerRef = useRef(null);

  useEffect(() => {
    ['cs_saved', 'cs_searches', 'cs_notifs'].forEach(removeStorage);
  }, []);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2400);
  }, []);

  const setConvos = useCallback((next) => {
    convosRef.current = next;
    setConvosState(next);
  }, []);

  const refreshData = useCallback(async (authUser) => {
    if (!supabase) {
      return;
    }
    if (!authUser?.emailVerified) {
      setProfiles([]);
      profileRef.current = [];
      setConvos([]);
      setRatings([]);
      setBlocks([]);
      setSaved([]);
      setSearches([]);
      setNotifs([]);
      setGroups([]);
      setGroupInvites([]);
      setDataLoading(true);
      setAppError('');
      try {
        const { data, error } = await supabase
          .from('listings')
          .select('id,owner_id,type,title,description,category,price,want,condition,place,course,bundle,photos,status,created_at')
          .order('created_at', { ascending: true });
        if (error) throw error;
        if (dataOwnerRef.current !== (authUser?.id || null)) return;
        setListings(
          (data || []).map((row) => ({
            ...toListing(row, []),
            claims: []
          }))
        );
      } catch (error) {
        if (dataOwnerRef.current === (authUser?.id || null)) {
          setAppError(`Couldn't load listings: ${error.message}`);
          setListings([]);
        }
      } finally {
        if (dataOwnerRef.current === (authUser?.id || null)) setDataLoading(false);
      }
      return;
    }

    setDataLoading(true);
    setAppError('');
    try {
      const [profileResult, roleResult, listingResult, ratingResult, blockResult, claimResult] = await Promise.all([
        supabase.from('profiles').select('id,email,full_name'),
        supabase.rpc('get_my_role'),
        supabase.from('listings').select('*').order('created_at', { ascending: true }),
        supabase.from('ratings').select('*').order('created_at', { ascending: true }),
        supabase.from('blocks').select('*'),
        supabase.from('donation_claims').select('*')
      ]);
      const [
        savedListingResult,
        savedSearchResult,
        notificationResult,
        groupMembershipResult,
        groupInviteResult
      ] = await Promise.all([
        supabase.from('saved_listings').select('listing_id').eq('user_id', authUser.id),
        supabase.from('saved_searches').select('*').eq('user_id', authUser.id).order('created_at', { ascending: true }),
        supabase.from('user_notifications').select('*').eq('recipient_id', authUser.id).order('created_at', { ascending: true }),
        supabase.from('campus_group_memberships').select('group_id,role').eq('user_id', authUser.id),
        supabase
          .from('campus_group_invites')
          .select('id,group_id,invited_by,created_at')
          .eq('invitee_id', authUser.id)
          .is('accepted_at', null)
      ]);
      const initialError =
        profileResult.error ||
        roleResult.error ||
        listingResult.error ||
        ratingResult.error ||
        blockResult.error ||
        claimResult.error ||
        savedListingResult.error ||
        savedSearchResult.error ||
        notificationResult.error ||
        groupMembershipResult.error ||
        groupInviteResult.error;
      if (initialError) throw initialError;
      if (roleResult.data !== 'user' && roleResult.data !== 'admin') {
        throw new Error('Could not load your account role.');
      }

      const profileRows = profileResult.data || [];
      const groupMemberships = groupMembershipResult.data || [];
      const groupInvitesForUser = groupInviteResult.data || [];
      const groupIds = [...new Set([
        ...groupMemberships.map((membership) => membership.group_id),
        ...groupInvitesForUser.map((invite) => invite.group_id)
      ])];
      let groupRows = [];
      if (groupIds.length) {
        const groupResult = await supabase.from('campus_groups').select('*').in('id', groupIds);
        if (groupResult.error) throw groupResult.error;
        groupRows = groupResult.data || [];
      }
      if (dataOwnerRef.current !== authUser.id) return;
      const profileById = new Map(profileRows.map((profile) => [profile.id, profile]));
      const groupById = new Map(groupRows.map((group) => [group.id, group]));
      const claimsByListing = new Map();
      for (const claim of claimResult.data || []) {
        const claimant = profileById.get(claim.claimant_id);
        if (!claimant) continue;
        const claims = claimsByListing.get(claim.listing_id) || [];
        claims.push({
          u: claimant.email,
          t: new Date(claim.created_at).getTime(),
          picked: claim.picked
        });
        claimsByListing.set(claim.listing_id, claims);
      }
      profileRef.current = profileRows;
      setProfiles(
        profileRows.map((profile) => ({
          id: profile.id,
          email: profile.email,
          name: profile.full_name
        }))
      );
      const currentProfile = profileById.get(authUser.id);
      if (currentProfile) {
        setUser((current) =>
          current?.id === authUser.id
            ? {
                ...current,
                name: currentProfile.full_name || current.name,
                role: roleResult.data
              }
            : current
        );
      }
      setListings(
        (listingResult.data || []).map((row) => ({
          ...toListing(row, profileRows),
          claims: claimsByListing.get(row.id) || []
        }))
      );
      setRatings((ratingResult.data || []).map((row) => toRating(row, profileRows)));
      setBlocks(
        (blockResult.data || []).map((row) => ({
          by: profileById.get(row.blocker_id)?.email || '',
          to: profileById.get(row.blocked_id)?.email || '',
          t: new Date(row.created_at).getTime()
        }))
      );
      setSaved(
        (savedListingResult.data || []).map((row) => ({
          u: authUser.email,
          id: row.listing_id
        }))
      );
      setSearches(
        (savedSearchResult.data || []).map((row) => ({
          id: row.id,
          owner: authUser.email,
          label: row.label,
          ...(row.criteria || {})
        }))
      );
      setNotifs(
        (notificationResult.data || []).map((row) => ({
          id: row.id,
          to: authUser.email,
          text: row.text,
          listingId: row.listing_id,
          t: new Date(row.created_at).getTime(),
          read: Boolean(row.read_at)
        }))
      );
      setGroups(
        groupMemberships
          .map((membership) => ({
            ...groupById.get(membership.group_id),
            role: membership.role
          }))
          .filter((group) => group.id)
      );
      setGroupInvites(
        groupInvitesForUser
          .map((invite) => ({
            ...invite,
            group: groupById.get(invite.group_id),
            inviter: profileById.get(invite.invited_by)?.full_name || 'Student'
          }))
          .filter((invite) => invite.group)
      );

      const convoResult = await supabase
        .from('conversations')
        .select('*')
        .or(`participant1_id.eq.${authUser.id},participant2_id.eq.${authUser.id}`);
      if (convoResult.error) throw convoResult.error;

      const conversationRows = convoResult.data || [];
      let messageRows = [];
      if (conversationRows.length) {
        const messageResult = await supabase
          .from('messages')
          .select('*')
          .in(
            'conversation_id',
            conversationRows.map((row) => row.id)
          )
          .order('created_at', { ascending: true });
        if (messageResult.error) throw messageResult.error;
        messageRows = messageResult.data || [];
      }

      const nextConvos = conversationRows.map((row) => {
        const first = profileById.get(row.participant1_id);
        const second = profileById.get(row.participant2_id);
        const firstReadAt = row.participant1_read_at
          ? new Date(row.participant1_read_at).getTime()
          : 0;
        const secondReadAt = row.participant2_read_at
          ? new Date(row.participant2_read_at).getTime()
          : 0;
        const convoMessages = messageRows
          .filter((message) => message.conversation_id === row.id)
          .map((message) => toMessage(message, profileRows));
        const unread = {};
        for (const [participant, readAt] of [
          [first, firstReadAt],
          [second, secondReadAt]
        ]) {
          if (!participant) continue;
          unread[participant.email] = convoMessages.filter(
            (message) => message.from !== participant.email && message.t > readAt
          ).length;
        }
        return {
          id: row.id,
          listingId: row.listing_id,
          title: '',
          buyer: first?.email || '',
          seller: second?.email || '',
          messages: convoMessages,
          unread,
          hidden: {
            [first?.email]: Boolean(row.participant1_hidden_at),
            [second?.email]: Boolean(row.participant2_hidden_at)
          },
          cleared: {
            [first?.email]: row.participant1_cleared_at
              ? new Date(row.participant1_cleared_at).getTime()
              : 0,
            [second?.email]: row.participant2_cleared_at
              ? new Date(row.participant2_cleared_at).getTime()
              : 0
          },
          readAt: {
            [first?.email]: firstReadAt,
            [second?.email]: secondReadAt
          }
        };
      });
      for (const convo of nextConvos) {
        const listing = (listingResult.data || []).find((row) => row.id === convo.listingId);
        if (listing) {
          convo.title = `${listing.type === 'request' ? 'Wanted: ' : ''}${listing.title}`;
        }
      }
      convosRef.current = nextConvos;
      setConvosState(nextConvos);
      setDataLoading(false);
    } catch (error) {
      if (dataOwnerRef.current !== authUser.id) return;
      setDataLoading(false);
      setAppError(`Couldn't load Campus Swap data: ${error.message}`);
    }
  }, [setConvos]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return undefined;
    }
    let active = true;
    const applySession = (session) => {
      if (!active) return;
      const authUser = session?.user;
      const nextUserId = authUser?.id || null;
      if (dataOwnerRef.current !== nextUserId) {
        dataOwnerRef.current = nextUserId;
        profileRef.current = [];
        convosRef.current = [];
        setProfiles([]);
        setListings([]);
        setConvosState([]);
        setRatings([]);
        setBlocks([]);
        setSaved([]);
        setSearches([]);
        setNotifs([]);
        setGroups([]);
        setGroupInvites([]);
        setAppError('');
      }
      if (!authUser) {
        setUser(null);
        setAuthLoading(false);
        return;
      }
      setUser({
        id: authUser.id,
        email: authUser.email || '',
        name: authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Student',
        emailVerified: Boolean(authUser.email_confirmed_at)
      });
      setAuthLoading(false);
    };

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) {
          setAppError(`Couldn't restore your session: ${error.message}`);
          setAuthLoading(false);
          return;
        }
        applySession(data.session);
      })
      .catch((error) => {
        setAppError(`Couldn't restore your session: ${error.message}`);
        setAuthLoading(false);
      });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthModal({ open: true, mode: 'reset', afterLogin: null });
      }
      applySession(session);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authLoading) refreshData(user);
  }, [authLoading, user?.id, user?.emailVerified, refreshData]);

  useEffect(() => {
    if (!supabase || authLoading || !user?.id || !user.emailVerified) return undefined;

    let refreshTimer = null;
    const queueRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshData(user);
      }, 100);
    };

    const channel = supabase
      .channel(`campus-chat-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        queueRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        queueRefresh
      )
      .subscribe();

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      supabase.removeChannel(channel);
    };
  }, [authLoading, user?.id, user?.emailVerified, refreshData]);

  const authModalInit = { open: false, mode: 'login', afterLogin: null };
  const [authModal, setAuthModal] = useState(authModalInit);
  const [postModal, setPostModal] = useState({ open: false, type: 'sell', title: '', editItem: null });
  const [detailModal, setDetailModal] = useState({ open: false, listingId: null });
  const [profileModal, setProfileModal] = useState({ open: false, email: null });
  const [rateModal, setRateModal] = useState({ open: false, listing: null });
  const [doneModal, setDoneModal] = useState({ open: false, listing: null });
  const [holdModal, setHoldModal] = useState({ open: false, listing: null });
  const [offerModal, setOfferModal] = useState({ open: false });
  const [swapModal, setSwapModal] = useState({ open: false });
  const [reportModal, setReportModal] = useState({ open: false, type: '', target: '', label: '' });
  const [adminModal, setAdminModal] = useState({ open: false });
  const [alertsModal, setAlertsModal] = useState({ open: false });
  const [groupsModal, setGroupsModal] = useState({ open: false });
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [activeChatId, setActiveChatId] = useState(null);

  const requireLogin = useCallback(
    (callback) => {
      if (!user) {
        setAuthModal({ open: true, mode: 'login', afterLogin: callback });
      } else if (!user.emailVerified) {
        toast('Verify your email before using this feature.');
      } else {
        try {
          const result = callback();
          if (result && typeof result.then === 'function') {
            result.catch((error) => toast(`Action failed: ${error.message}`));
          }
        } catch (error) {
          toast(`Action failed: ${error.message}`);
        }
      }
    },
    [user, toast]
  );

  const signUp = useCallback(async (email, password, fullName) => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: { full_name: fullName.trim() || 'Student' },
        emailRedirectTo: window.location.origin
      }
    });
    if (error) throw error;
    return data;
  }, []);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    });
    if (error) throw error;
    if (!data.user?.email_confirmed_at) {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      throw new Error('Verify your email address before signing in.');
    }
    setAuthModal(authModalInit);
    return data;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin
      }
    });
    if (error) throw error;
  }, []);

  const sendPasswordReset = useCallback(async (email) => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/`
    });
    if (error) throw error;
  }, []);

  const updatePassword = useCallback(async (password) => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    setAuthModal(authModalInit);
  }, []);

  const resendVerification = useCallback(async (email) => {
    if (!supabase) throw new Error(supabaseConfigError);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim().toLowerCase()
    });
    if (error) throw error;
  }, []);

  const logoutUser = useCallback(async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      toast(`Couldn't log out: ${error.message}`);
      return;
    }
    setIsChatOpen(false);
    setActiveChatId(null);
    toast('Logged out');
  }, [toast]);

  const nameOf = useCallback(
    (email) => profiles.find((profile) => profile.email === email)?.name || 'Student',
    [profiles]
  );

  const notify = useCallback(
    async (toEmail, text, listingId, sender = user) => {
      if (!supabase || !sender?.emailVerified || !toEmail || toEmail === sender.email) return;
      const recipient = profileRef.current.find((profile) => profile.email === toEmail);
      if (!recipient) {
        toast("Couldn't find the alert recipient.");
        return;
      }
      try {
        const { error } = await supabase.from('user_notifications').insert({
          sender_id: sender.id,
          recipient_id: recipient.id,
          listing_id: listingId || null,
          text
        });
        if (error) toast(`Couldn't send alert: ${error.message}`);
      } catch (error) {
        toast(`Couldn't send alert: ${error.message}`);
      }
    },
    [user, toast]
  );

  const runMatching = useCallback(
    (item) => {
      const others = listings.filter(
        (listing) =>
          listing.owner !== item.owner &&
          listing.status !== 'done' &&
          !blocks.some(
            (block) =>
              (block.by === listing.owner && block.to === item.owner) ||
              (block.by === item.owner && block.to === listing.owner)
          )
      );
      if (item.type === 'request') {
        others
          .filter((listing) => listing.type !== 'request' && overlap(item, listing))
          .forEach((listing) =>
            notify(listing.owner, `Someone is looking for “${item.title}”. You listed “${listing.title}”.`, item.id)
          );
      } else {
        others
          .filter((listing) => listing.type === 'request' && overlap(listing, item))
          .forEach((listing) =>
            notify(listing.owner, `“${item.title}” was just posted and matches your request “${listing.title}”.`, item.id)
          );
      }
    },
    [listings, blocks, notify]
  );

  const saveListingItem = useCallback(
    async (data, editId = null) => {
      if (!supabase || !user?.emailVerified) {
        toast('Verify your email before posting.');
        return false;
      }
      const row = {
        type: data.type,
        title: data.title,
        description: data.desc || '',
        category: data.category,
        price: data.price === '' ? null : Number(data.price),
        want: data.want || '',
        condition: data.cond || 'good',
        place: data.place || '',
        course: data.course || '',
        bundle: Boolean(data.bundle),
        photos: data.photos || (data.photo ? [data.photo] : [])
      };
      const query = editId
        ? supabase.from('listings').update(row).eq('id', editId).eq('owner_id', user.id)
        : supabase.from('listings').insert({ ...row, owner_id: user.id });
      const { data: savedRows, error } = await query.select('*');
      if (error) {
        toast(`Couldn't save listing: ${error.message}`);
        return false;
      }
      if (!savedRows?.length) {
        toast('You can only edit your own listings.');
        return false;
      }
      const currentProfiles = [
        ...profileRef.current.filter((profile) => profile.id !== user.id),
        { id: user.id, email: user.email }
      ];
      const savedListing = toListing(savedRows[0], currentProfiles);
      setListings((current) =>
        editId
          ? current.map((listing) => (listing.id === editId ? savedListing : listing))
          : [...current, savedListing]
      );
      if (!editId) {
        runMatching(savedListing);
        await refreshData(user);
      }
      setPostModal({ open: false, type: 'sell', title: '', editItem: null });
      toast(editId ? 'Listing updated' : savedListing.type === 'request' ? 'Request posted' : 'Listing published');
      return true;
    },
    [user, toast, runMatching, refreshData]
  );

  const deleteListing = useCallback(
    async (listing) => {
      if (!window.confirm(`Delete "${listing.title}" from Campus Swap? This can't be undone.`)) return;
      const { data, error } = await supabase
        .from('listings')
        .delete()
        .eq('id', listing.id)
        .select('id');
      if (error) {
        toast(`Couldn't delete listing: ${error.message}`);
        return;
      }
      if (!data?.length) {
        toast("You don't have permission to delete this listing.");
        return;
      }
      setListings((current) => current.filter((item) => item.id !== listing.id));
      if (detailModal.open && detailModal.listingId === listing.id) {
        setDetailModal({ open: false, listingId: null });
      }
      toast('Listing deleted');
    },
    [detailModal, toast]
  );

  const finishDone = useCallback(
    async (listing, partnerEmail) => {
      const partnerId = profileRef.current.find((profile) => profile.email === partnerEmail)?.id || null;
      const { data, error } = await supabase
        .from('listings')
        .update({ status: 'done', partner_id: partnerId, reserved_for: null, reserved_until: null })
        .eq('id', listing.id)
        .eq('owner_id', user.id)
        .select('id');
      if (error) {
        toast(`Couldn't complete exchange: ${error.message}`);
        return false;
      }
      if (!data?.length) {
        toast('Only the listing owner can mark this exchange complete.');
        return false;
      }
      if (listing.swapWith) {
        const { data: swapData, error: swapError } = await supabase
          .from('listings')
          .update({ status: 'done', partner_id: listing.owner === user.email ? partnerId : user.id })
          .eq('id', listing.swapWith)
          .eq('owner_id', user.id)
          .select('id');
        if (swapError) toast(`Couldn't complete the paired listing: ${swapError.message}`);
        else if (!swapData?.length) toast('The other listing must be completed by its owner.');
      }
      await refreshData(user);
      toast(DONE_LABEL[listing.type] + '. You can remove it from your listings now.');
      return true;
    },
    [user, toast, refreshData]
  );

  const holdFor = useCallback(
    async (listing, whoEmail) => {
      const reservedFor = profileRef.current.find((profile) => profile.email === whoEmail)?.id;
      if (!reservedFor) {
        toast("Couldn't reserve for that student.");
        return;
      }
      const { data, error } = await supabase
        .from('listings')
        .update({ reserved_for: reservedFor, reserved_until: new Date(Date.now() + HOLD_DURATION).toISOString() })
        .eq('id', listing.id)
        .eq('owner_id', user.id)
        .select('id');
      if (error) {
        toast(`Couldn't reserve listing: ${error.message}`);
        return;
      }
      if (!data?.length) {
        toast('Only the listing owner can reserve this item.');
        return;
      }
      await refreshData(user);
      notify(whoEmail, `“${listing.title}” is held for you for 24 hours.`, listing.id);
      toast('Held for ' + nameOf(whoEmail) + ' for 24 hours');
    },
    [user, toast, refreshData, notify, nameOf]
  );

  const clearHold = useCallback(
    async (listing) => {
      const { data, error } = await supabase
        .from('listings')
        .update({ reserved_for: null, reserved_until: null })
        .eq('id', listing.id)
        .eq('owner_id', user.id)
        .select('id');
      if (error) {
        toast(`Couldn't release hold: ${error.message}`);
        return;
      }
      if (!data?.length) {
        toast('Only the listing owner can release this hold.');
        return;
      }
      await refreshData(user);
      toast('Hold released');
    },
    [user, toast, refreshData]
  );

  const openChatForRef = useRef(null);

  const claimDonate = useCallback(
    (listing) => {
      requireLogin(async () => {
        if (!supabase) {
          toast('Chat service is unavailable.');
          return;
        }
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData.user?.email_confirmed_at) {
          toast(authError ? `Couldn't verify your login: ${authError.message}` : 'Verify your email before claiming an item.');
          return;
        }
        const currentUser = {
          id: authData.user.id,
          email: authData.user.email || '',
          emailVerified: true
        };
        if (!profileRef.current.some((profile) => profile.id === currentUser.id)) {
          dataOwnerRef.current = currentUser.id;
          await refreshData(currentUser);
        }

        const { data: listingRow, error: listingError } = await supabase
          .from('listings')
          .select('*')
          .eq('id', listing.id)
          .maybeSingle();
        if (listingError) {
          toast(`Couldn't load listing: ${listingError.message}`);
          return;
        }
        if (!listingRow || listingRow.type !== 'donate' || listingRow.status === 'done') {
          toast('This item is no longer available');
          return;
        }
        const currentListing = toListing(listingRow, profileRef.current);
        const { data: existingClaim, error: claimCheckError } = await supabase
          .from('donation_claims')
          .select('claimant_id')
          .eq('listing_id', listing.id)
          .eq('claimant_id', currentUser.id)
          .maybeSingle();
        if (claimCheckError) {
          toast(`Couldn't check the donation queue: ${claimCheckError.message}`);
          return;
        }
        if (existingClaim) {
          toast("You're already in the queue");
          openChatForRef.current?.(currentListing);
          return;
        }
        const { error } = await supabase.from('donation_claims').insert({
          listing_id: listing.id,
          claimant_id: currentUser.id
        });
        if (error) {
          toast(`Couldn't join the donation queue: ${error.message}`);
          return;
        }
        await refreshData(currentUser);
        const owner = profileRef.current.find((profile) => profile.id === currentListing.ownerId);
        if (owner) {
          notify(
            owner.email,
            nameOf(currentUser.email) + ' claimed “' + currentListing.title + '”. Pick someone from the donation queue.',
            listing.id,
            currentUser
          );
        }
        toast("You're in the donation queue");
        openChatForRef.current?.(currentListing);
      });
    },
    [requireLogin, toast, refreshData, notify, nameOf]
  );

  const leaveDonationQueue = useCallback(
    async (listing) => {
      const { error } = await supabase
        .from('donation_claims')
        .delete()
        .eq('listing_id', listing.id)
        .eq('claimant_id', user.id);
      if (error) {
        toast(`Couldn't leave the donation queue: ${error.message}`);
        return;
      }
      await refreshData(user);
      toast('You left the donation queue');
    },
    [user, toast, refreshData]
  );

  const pickClaim = useCallback(
    async (listing, chosenEmail) => {
      const chosenId = profileRef.current.find((profile) => profile.email === chosenEmail)?.id;
      if (!chosenId) {
        toast("Couldn't find that student's profile.");
        return;
      }
      const { error: clearError } = await supabase
        .from('donation_claims')
        .update({ picked: false })
        .eq('listing_id', listing.id);
      if (clearError) {
        toast(`Couldn't update donation queue: ${clearError.message}`);
        return;
      }
      const { error: pickError } = await supabase
        .from('donation_claims')
        .update({ picked: true })
        .eq('listing_id', listing.id)
        .eq('claimant_id', chosenId);
      if (pickError) {
        toast(`Couldn't select a claimant: ${pickError.message}`);
        return;
      }
      const { data, error } = await supabase
        .from('listings')
        .update({
          reserved_for: chosenId,
          reserved_until: new Date(Date.now() + HOLD_DURATION).toISOString()
        })
        .eq('id', listing.id)
        .eq('owner_id', user.id)
        .select('id');
      if (error) {
        toast(`Couldn't select a claimant: ${error.message}`);
        return;
      }
      if (!data?.length) {
        toast('Only the listing owner can select a claimant.');
        return;
      }
      await refreshData(user);
      notify(chosenEmail, `“${listing.title}” is held for you for 24 hours.`, listing.id);
      (listing.claims || []).forEach((claim) => {
        if (claim.u !== chosenEmail) notify(claim.u, `The donor picked someone else for “${listing.title}”.`, listing.id);
      });
      toast('Picked ' + nameOf(chosenEmail) + '. Item is held for 24 hours.');
    },
    [user, toast, refreshData, notify, nameOf]
  );

  const toggleSave = useCallback(
    (listingId) => {
      requireLogin(async () => {
        const has = saved.some((item) => item.u === user.email && item.id === listingId);
        const result = has
          ? await supabase
              .from('saved_listings')
              .delete()
              .eq('user_id', user.id)
              .eq('listing_id', listingId)
          : await supabase.from('saved_listings').insert({
              user_id: user.id,
              listing_id: listingId
            });
        if (result.error) {
          toast(`Couldn't update saved listings: ${result.error.message}`);
          return;
        }
        setSaved((current) =>
          has
            ? current.filter((item) => !(item.u === user.email && item.id === listingId))
            : [...current, { u: user.email, id: listingId }]
        );
        toast(has ? 'Removed from saved' : 'Saved to your wishlist');
      });
    },
    [saved, user, requireLogin, toast]
  );

  const saveSearch = useCallback(
    async (label, criteria) => {
      if (!supabase || !user?.emailVerified) {
        toast('Verify your email before saving a search.');
        return false;
      }
      const { data, error } = await supabase
        .from('saved_searches')
        .insert({ user_id: user.id, label, criteria })
        .select('id')
        .single();
      if (error) {
        toast(`Couldn't save search: ${error.message}`);
        return false;
      }
      setSearches((current) => [...current, { id: data.id, owner: user.email, label, ...criteria }]);
      toast("Search saved. You'll get an alert for new matches.");
      return true;
    },
    [user, toast]
  );

  const deleteSavedSearch = useCallback(
    async (searchId) => {
      if (!supabase || !user) return;
      const { error } = await supabase
        .from('saved_searches')
        .delete()
        .eq('id', searchId)
        .eq('user_id', user.id);
      if (error) {
        toast(`Couldn't remove saved search: ${error.message}`);
        return;
      }
      setSearches((current) => current.filter((search) => search.id !== searchId));
    },
    [user, toast]
  );

  const markNotificationsRead = useCallback(async () => {
    if (!supabase || !user) return;
    const { error } = await supabase
      .from('user_notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('recipient_id', user.id)
      .is('read_at', null);
    if (error) {
      toast(`Couldn't mark alerts as read: ${error.message}`);
      return;
    }
    setNotifs((current) => current.map((notification) => ({ ...notification, read: true })));
  }, [user, toast]);

  const toggleBlock = useCallback(
    async (otherEmail) => {
      requireLogin(async () => {
        const other = profileRef.current.find((profile) => profile.email === otherEmail);
        if (!other) {
          toast("Couldn't find that student's profile.");
          return;
        }
        const existing = blocks.find((block) => block.by === user.email && block.to === otherEmail);
        const result = existing
          ? await supabase.from('blocks').delete().eq('blocker_id', user.id).eq('blocked_id', other.id)
          : await supabase.from('blocks').insert({ blocker_id: user.id, blocked_id: other.id });
        if (result.error) {
          toast(`Couldn't update block: ${result.error.message}`);
          return;
        }
        setBlocks((current) =>
          existing
            ? current.filter((block) => !(block.by === user.email && block.to === otherEmail))
            : [...current, { by: user.email, to: otherEmail, t: Date.now() }]
        );
        toast(existing ? 'Unblocked ' + nameOf(otherEmail) : 'Blocked ' + nameOf(otherEmail));
      });
    },
    [blocks, user, requireLogin, toast, nameOf]
  );

  const createPrivateGroup = useCallback(
    async (name, description) => {
      if (!supabase || !user?.emailVerified) {
        toast('Verify your email before creating a group.');
        return false;
      }
      const { data, error } = await supabase.rpc('create_private_group', {
        p_name: name.trim(),
        p_description: description.trim()
      });
      if (error) {
        toast(`Couldn't create group: ${error.message}`);
        return false;
      }
      await refreshData(user);
      return data;
    },
    [user, toast, refreshData]
  );

  const inviteToGroup = useCallback(
    async (groupId, email) => {
      const invitee = profileRef.current.find(
        (profile) => profile.email === email.trim().toLowerCase()
      );
      if (!invitee || !user || !supabase) {
        toast("Couldn't find a campus account for that email.");
        return false;
      }
      const { error } = await supabase.from('campus_group_invites').insert({
        group_id: groupId,
        invitee_id: invitee.id,
        invited_by: user.id
      });
      if (error) {
        toast(`Couldn't send invitation: ${error.message}`);
        return false;
      }
      toast('Group invitation sent');
      return true;
    },
    [user, toast]
  );

  const acceptGroupInvite = useCallback(
    async (inviteId) => {
      if (!supabase || !user) return false;
      const { error } = await supabase.rpc('accept_private_group_invite', {
        p_invite_id: inviteId
      });
      if (error) {
        toast(`Couldn't accept invitation: ${error.message}`);
        return false;
      }
      await refreshData(user);
      return true;
    },
    [user, toast, refreshData]
  );

  const leavePrivateGroup = useCallback(
    async (groupId) => {
      if (!supabase || !user) return false;
      const { error } = await supabase
        .from('campus_group_memberships')
        .delete()
        .eq('group_id', groupId)
        .eq('user_id', user.id);
      if (error) {
        toast(`Couldn't leave group: ${error.message}`);
        return false;
      }
      await refreshData(user);
      return true;
    },
    [user, toast, refreshData]
  );

  const deletePrivateGroup = useCallback(
    async (groupId) => {
      if (!supabase || !user) return false;
      const { error } = await supabase.from('campus_groups').delete().eq('id', groupId);
      if (error) {
        toast(`Couldn't delete group: ${error.message}`);
        return false;
      }
      await refreshData(user);
      return true;
    },
    [user, toast, refreshData]
  );

  const createGroupPost = useCallback(
    async (groupId, text) => {
      if (!supabase || !user) return false;
      const { error } = await supabase.from('campus_group_posts').insert({
        group_id: groupId,
        author_id: user.id,
        text: text.trim()
      });
      if (error) {
        toast(`Couldn't post to group: ${error.message}`);
        return false;
      }
      return true;
    },
    [user, toast]
  );

  const persistConversations = useCallback(
    async (nextConvos) => {
      const previousConvos = convosRef.current;
      convosRef.current = nextConvos;
      setConvosState(nextConvos);
      if (!supabase || !user?.emailVerified) return;
      const profileByEmail = new Map(profileRef.current.map((profile) => [profile.email, profile]));
      for (const convo of nextConvos) {
        const firstId = profileByEmail.get(convo.buyer)?.id;
        const secondId = profileByEmail.get(convo.seller)?.id;
        if (!firstId || !secondId) continue;
        const previous = previousConvos.find((item) => item.id === convo.id);
        const hasOwnConversationState =
          convo.hidden && Object.hasOwn(convo.hidden, user.email);
        const hasOwnReadState =
          convo.readAt && Object.hasOwn(convo.readAt, user.email);
        const hasOwnClearedState =
          convo.cleared && Object.hasOwn(convo.cleared, user.email);
        if (hasOwnConversationState || hasOwnReadState || hasOwnClearedState) {
          const { error } = await supabase.rpc('update_my_conversation_state', {
            p_conversation_id: convo.id,
            p_hidden_at: convo.hidden?.[user.email] ? new Date().toISOString() : null,
            p_read_at: convo.readAt?.[user.email]
              ? new Date(convo.readAt[user.email]).toISOString()
              : null,
            p_cleared_at: convo.cleared?.[user.email]
              ? new Date(convo.cleared[user.email]).toISOString()
              : null
          });
          if (error) toast(`Couldn't update conversation: ${error.message}`);
        }

        for (const message of convo.messages) {
          const oldMessage = previous?.messages.find((item) => item.id === message.id);
          const sender = profileByEmail.get(message.from);
          if (!sender) continue;
          const { id, from, t, text, deleted, delFor, ...payload } = message;
          const fields = {
            text: deleted ? '' : text || '',
            payload,
            deleted_for: (delFor || [])
              .map((email) => profileByEmail.get(email)?.id)
              .filter(Boolean),
            deleted_for_everyone: Boolean(deleted)
          };
          if (!oldMessage) {
            const { error } = await supabase.from('messages').insert({
              id,
              conversation_id: convo.id,
              sender_id: sender.id,
              ...fields
            });
            if (error) toast(`Couldn't send message: ${error.message}`);
          } else if (JSON.stringify(oldMessage) !== JSON.stringify(message)) {
            const { error } = await supabase.from('messages').update(fields).eq('id', id);
            if (error) toast(`Couldn't update message: ${error.message}`);
          }
        }
      }
    },
    [user, toast]
  );

  const deleteChatMessages = useCallback(
    async (conversationId, messages, choice) => {
      if (!supabase || !user?.id) {
        toast(!user?.id ? 'Sign in to delete chat messages.' : 'Chat service is unavailable.');
        return false;
      }

      const profileByEmail = new Map(profileRef.current.map((profile) => [profile.email, profile]));
      for (const message of messages) {
        const changes =
          choice === 'all'
            ? { text: '', deleted_for_everyone: true }
            : {
                deleted_for: [
                  ...new Set(
                    [...(message.delFor || []), user.email]
                      .map((email) => profileByEmail.get(email)?.id)
                      .filter(Boolean)
                  )
                ]
              };

        let query = supabase
          .from('messages')
          .update(changes)
          .eq('id', message.id)
          .eq('conversation_id', conversationId);
        if (choice === 'all') query = query.eq('sender_id', user.id);

        const { data, error } = await query.select('id');
        if (error || !data?.length) {
          await refreshData(user);
          toast(
            error
              ? `Couldn't delete message: ${error.message}`
              : "Couldn't delete message. It may no longer be available."
          );
          return false;
        }
      }

      await refreshData(user);
      toast(choice === 'all' ? 'Deleted for everyone' : 'Deleted for you');
      return true;
    },
    [user, toast, refreshData]
  );

  const openChatFor = useCallback(
    async (listing) => {
      requireLogin(async () => {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData.user?.email_confirmed_at) {
          toast(authError ? `Couldn't verify your login: ${authError.message}` : 'Verify your email before contacting an owner.');
          return;
        }
        const currentUser = {
          id: authData.user.id,
          email: authData.user.email || '',
          emailVerified: true
        };
        if (!profileRef.current.some((profile) => profile.id === currentUser.id)) {
          dataOwnerRef.current = currentUser.id;
          await refreshData(currentUser);
        }

        const { data: listingRow, error: listingError } = await supabase
          .from('listings')
          .select('*')
          .eq('id', listing.id)
          .maybeSingle();
        if (listingError) {
          toast(`Couldn't load listing: ${listingError.message}`);
          return;
        }
        if (!listingRow || listingRow.status === 'done') {
          toast('This item is no longer available');
          return;
        }
        const currentListing = toListing(listingRow, profileRef.current);
        const owner = profileRef.current.find(
          (profile) => profile.id === currentListing.ownerId || profile.email === currentListing.owner
        );
        if (!owner || owner.id === currentUser.id) {
          toast("You can't start a conversation with yourself.");
          return;
        }
        const { data: ownBlock, error: blockError } = await supabase
          .from('blocks')
          .select('blocker_id')
          .eq('blocker_id', currentUser.id)
          .eq('blocked_id', owner.id)
          .maybeSingle();
        if (blockError) {
          toast(`Couldn't check your block settings: ${blockError.message}`);
          return;
        }
        if (ownBlock || blocks.some((block) => block.by === currentUser.email && block.to === owner.email)) {
          toast("You can't message this student");
          return;
        }
        if (isHeld(currentListing) && currentListing.reservedFor !== currentUser.email) {
          toast('This item is held for another student');
          return;
        }
        let conversation = convosRef.current.find(
          (item) =>
            item.listingId === currentListing.id &&
            [item.buyer, item.seller].includes(currentUser.email) &&
            [item.buyer, item.seller].includes(owner.email)
        );
        if (!conversation) {
          const { data, error } = await supabase
            .from('conversations')
            .insert({
              listing_id: currentListing.id,
              participant1_id: currentUser.id,
              participant2_id: owner.id
            })
            .select('*')
            .single();
          if (error && error.code !== '23505') {
            toast(`Couldn't start conversation: ${error.message}`);
            return;
          }
          if (data) {
            conversation = {
              id: data.id,
              listingId: currentListing.id,
              title: `${currentListing.type === 'request' ? 'Wanted: ' : ''}${currentListing.title}`,
              buyer: currentUser.email,
              seller: owner.email,
              messages: [],
              unread: {},
              hidden: {},
              cleared: {},
              readAt: {}
            };
          } else {
            const { data: existing, error: existingError } = await supabase
              .from('conversations')
              .select('*')
              .eq('listing_id', currentListing.id)
              .or(
                `and(participant1_id.eq.${currentUser.id},participant2_id.eq.${owner.id}),and(participant1_id.eq.${owner.id},participant2_id.eq.${currentUser.id})`
              )
              .maybeSingle();
            if (existingError) {
              toast(`Couldn't open conversation: ${existingError.message}`);
              return;
            }
            if (!existing) {
              toast("Couldn't find the existing conversation.");
              return;
            }
            conversation = {
              id: existing.id,
              listingId: currentListing.id,
              title: `${currentListing.type === 'request' ? 'Wanted: ' : ''}${currentListing.title}`,
              buyer: profileRef.current.find((profile) => profile.id === existing.participant1_id)?.email || '',
              seller: profileRef.current.find((profile) => profile.id === existing.participant2_id)?.email || '',
              messages: [],
              unread: {},
              hidden: {},
              cleared: {},
              readAt: {}
            };
          }
        }
        const visibleConversation = {
          ...conversation,
          hidden: { ...(conversation.hidden || {}), [currentUser.email]: false }
        };
        const currentConvos = convosRef.current;
        setConvos([...currentConvos.filter((item) => item.id !== visibleConversation.id), visibleConversation]);
        setActiveChatId(conversation.id);
        setIsChatOpen(true);
      });
    },
    [blocks, requireLogin, toast, setConvos, refreshData]
  );
  openChatForRef.current = openChatFor;

  const submitRating = useCallback(
    async (listingId, revieweeEmail, stars, text) => {
      const reviewee = profileRef.current.find((profile) => profile.email === revieweeEmail);
      if (!reviewee || !user) {
        toast("Couldn't find the exchange participant.");
        return false;
      }
      const { error } = await supabase.from('ratings').insert({
        listing_id: listingId,
        reviewer_id: user.id,
        reviewee_id: reviewee.id,
        stars: Number(stars),
        text: text.trim()
      });
      if (error) {
        toast(`Couldn't submit rating: ${error.message}`);
        return false;
      }
      await refreshData(user);
      toast('Rating submitted');
      return true;
    },
    [user, toast, refreshData]
  );

  const value = useMemo(
    () => ({
      user,
      users: profiles,
      logoutUser,
      authLoading,
      dataLoading,
      appError,
      refreshData: () => refreshData(user),
      nameOf,
      listings,
      setListings,
      saveListingItem,
      deleteListing,
      finishDone,
      holdFor,
      clearHold,
      claimDonate,
      leaveDonationQueue,
      pickClaim,
      convos,
      setConvos: persistConversations,
      deleteChatMessages,
      ratings,
      blocks,
      setBlocks,
      saved,
      toggleSave,
      saveSearch,
      deleteSavedSearch,
      markNotificationsRead,
      toggleBlock,
      searches,
      notifs,
      typing,
      setTyping,
      groups,
      groupInvites,
      createPrivateGroup,
      inviteToGroup,
      acceptGroupInvite,
      leavePrivateGroup,
      deletePrivateGroup,
      createGroupPost,
      toast,
      toastMsg,
      requireLogin,
      signUp,
      signIn,
      signInWithGoogle,
      sendPasswordReset,
      updatePassword,
      resendVerification,
      notify,
      runMatching,
      submitRating,
      openChatFor,
      isChatOpen,
      setIsChatOpen,
      activeChatId,
      setActiveChatId,
      authModal,
      setAuthModal,
      postModal,
      setPostModal,
      detailModal,
      setDetailModal,
      profileModal,
      setProfileModal,
      rateModal,
      setRateModal,
      doneModal,
      setDoneModal,
      holdModal,
      setHoldModal,
      offerModal,
      setOfferModal,
      swapModal,
      setSwapModal,
      reportModal,
      setReportModal,
      adminModal,
      setAdminModal,
      alertsModal,
      setAlertsModal,
      groupsModal,
      setGroupsModal
    }),
    [
      user,
      profiles,
      logoutUser,
      authLoading,
      dataLoading,
      appError,
      refreshData,
      nameOf,
      listings,
      saveListingItem,
      deleteListing,
      finishDone,
      holdFor,
      clearHold,
      claimDonate,
      leaveDonationQueue,
      pickClaim,
      convos,
      persistConversations,
      deleteChatMessages,
      ratings,
      blocks,
      saved,
      toggleSave,
      saveSearch,
      deleteSavedSearch,
      markNotificationsRead,
      toggleBlock,
      searches,
      notifs,
      typing,
      groups,
      groupInvites,
      createPrivateGroup,
      inviteToGroup,
      acceptGroupInvite,
      leavePrivateGroup,
      deletePrivateGroup,
      createGroupPost,
      toast,
      toastMsg,
      requireLogin,
      signUp,
      signIn,
      signInWithGoogle,
      sendPasswordReset,
      updatePassword,
      resendVerification,
      notify,
      runMatching,
      submitRating,
      openChatFor,
      isChatOpen,
      activeChatId,
      authModal,
      postModal,
      detailModal,
      profileModal,
      rateModal,
      doneModal,
      holdModal,
      offerModal,
      swapModal,
      reportModal,
      adminModal,
      alertsModal,
      groupsModal
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export const useApp = () => useContext(AppContext);
