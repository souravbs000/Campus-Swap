import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function GroupsModal() {
  const {
    groupsModal,
    setGroupsModal,
    user,
    users,
    groups,
    groupInvites,
    createPrivateGroup,
    inviteToGroup,
    acceptGroupInvite,
    leavePrivateGroup,
    deletePrivateGroup,
    createGroupPost
  } = useApp();

  const [activeGroupId, setActiveGroupId] = useState(null);
  const [groupName, setGroupName] = useState('');
  const [groupDescription, setGroupDescription] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [postText, setPostText] = useState('');
  const [posts, setPosts] = useState([]);
  const [members, setMembers] = useState([]);
  const [loadingGroup, setLoadingGroup] = useState(false);
  const [error, setError] = useState('');

  const activeGroup = groups.find((group) => group.id === activeGroupId);

  useEffect(() => {
    if (!groupsModal.open) return;
    if (!activeGroupId || !groups.some((group) => group.id === activeGroupId)) {
      setActiveGroupId(groups[0]?.id || null);
    }
  }, [groupsModal.open, groups, activeGroupId]);

  useEffect(() => {
    if (!groupsModal.open || !activeGroupId || !supabase) return undefined;
    let active = true;
    setLoadingGroup(true);
    setError('');

    Promise.all([
      supabase
        .from('campus_group_posts')
        .select('id,author_id,text,created_at')
        .eq('group_id', activeGroupId)
        .order('created_at', { ascending: true }),
      supabase
        .from('campus_group_memberships')
        .select('user_id,role,created_at')
        .eq('group_id', activeGroupId)
        .order('created_at', { ascending: true })
    ])
      .then(([postResult, memberResult]) => {
        if (!active) return;
        const resultError = postResult.error || memberResult.error;
        if (resultError) {
          setError(`Couldn't load group details: ${resultError.message}`);
          return;
        }
        setPosts(postResult.data || []);
        setMembers(memberResult.data || []);
      })
      .catch((loadError) => {
        if (active) setError(`Couldn't load group details: ${loadError.message}`);
      })
      .finally(() => {
        if (active) setLoadingGroup(false);
      });

    return () => {
      active = false;
    };
  }, [groupsModal.open, activeGroupId]);

  if (!groupsModal.open) return null;

  const close = () => {
    setGroupsModal({ open: false });
    setError('');
  };

  const handleCreateGroup = async (event) => {
    event.preventDefault();
    setError('');
    const id = await createPrivateGroup(groupName, groupDescription);
    if (!id) return;
    setGroupName('');
    setGroupDescription('');
    setActiveGroupId(id);
  };

  const handleInvite = async (event) => {
    event.preventDefault();
    setError('');
    if (await inviteToGroup(activeGroupId, inviteEmail)) setInviteEmail('');
  };

  const handlePost = async (event) => {
    event.preventDefault();
    if (!postText.trim()) return;
    if (await createGroupPost(activeGroupId, postText)) {
      setPostText('');
      const { data, error: loadError } = await supabase
        .from('campus_group_posts')
        .select('id,author_id,text,created_at')
        .eq('group_id', activeGroupId)
        .order('created_at', { ascending: true });
      if (loadError) setError(`Post sent, but couldn't refresh the group: ${loadError.message}`);
      else setPosts(data || []);
    }
  };

  const handleDeletePost = async (postId) => {
    const { error: deleteError } = await supabase
      .from('campus_group_posts')
      .delete()
      .eq('id', postId);
    if (deleteError) {
      setError(`Couldn't delete post: ${deleteError.message}`);
      return;
    }
    setPosts((current) => current.filter((post) => post.id !== postId));
  };

  const memberDetails = members.map((member) => ({
    ...member,
    profile: users.find((profile) => profile.id === member.user_id)
  }));
  const isManager = activeGroup && ['owner', 'admin'].includes(activeGroup.role);

  return (
    <div className="modal-overlay" onClick={close}>
      <div
        className="modal-content groups-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="groups-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="groups-heading">
          <div>
            <h2 id="groups-title">Private groups</h2>
            <p className="chat-note">Only invited members can see group posts and members.</p>
          </div>
          <button type="button" className="chat-close" onClick={close} aria-label="Close groups">
            ×
          </button>
        </div>

        {error && <p className="err" role="alert">{error}</p>}

        {groupInvites.length > 0 && (
          <section className="group-invites" aria-label="Group invitations">
            <h3>Invitations</h3>
            {groupInvites.map((invite) => (
              <div className="group-invite-row" key={invite.id}>
                <span>
                  <strong>{invite.group.name}</strong>
                  <small>Invited by {invite.inviter}</small>
                </span>
                <button
                  type="button"
                  className="btn btn-dark sm"
                  onClick={async () => {
                    if (await acceptGroupInvite(invite.id)) setActiveGroupId(invite.group_id);
                  }}
                >
                  Accept
                </button>
              </div>
            ))}
          </section>
        )}

        <div className="groups-layout">
          <aside className="groups-list">
            <h3>Your groups</h3>
            {groups.length ? groups.map((group) => (
              <button
                key={group.id}
                type="button"
                aria-current={group.id === activeGroupId}
                onClick={() => setActiveGroupId(group.id)}
              >
                {group.name}
              </button>
            )) : <p className="chat-note">You haven't joined a group yet.</p>}

            {user?.emailVerified && (
              <form className="group-create-form" onSubmit={handleCreateGroup}>
                <h3>Create a group</h3>
                <label>
                  Name
                  <input
                    required
                    maxLength={80}
                    value={groupName}
                    onChange={(event) => setGroupName(event.target.value)}
                  />
                </label>
                <label>
                  Description
                  <textarea
                    maxLength={500}
                    rows={2}
                    value={groupDescription}
                    onChange={(event) => setGroupDescription(event.target.value)}
                  />
                </label>
                <button type="submit" className="btn btn-dark sm">Create private group</button>
              </form>
            )}
          </aside>

          <section className="group-detail">
            {activeGroup ? (
              <>
                <div className="group-detail-heading">
                  <div>
                    <h3>{activeGroup.name}</h3>
                    <p>{activeGroup.description || 'Private campus group'}</p>
                  </div>
                  {activeGroup.role === 'owner' ? (
                    <button
                      type="button"
                      className="btn btn-danger sm"
                      onClick={async () => {
                        if (window.confirm(`Delete the group “${activeGroup.name}” and its posts?`)) {
                          if (await deletePrivateGroup(activeGroup.id)) setActiveGroupId(null);
                        }
                      }}
                    >
                      Delete group
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost sm"
                      onClick={async () => {
                        if (await leavePrivateGroup(activeGroup.id)) setActiveGroupId(null);
                      }}
                    >
                      Leave group
                    </button>
                  )}
                </div>

                <details className="group-members">
                  <summary>Members ({memberDetails.length})</summary>
                  <ul>
                    {memberDetails.map((member) => (
                      <li key={member.user_id}>
                        {member.profile?.name || 'Student'}
                        <small>{member.role}</small>
                      </li>
                    ))}
                  </ul>
                </details>

                {isManager && (
                  <form className="group-invite-form" onSubmit={handleInvite}>
                    <label>
                      Invite a campus member
                      <select
                        required
                        value={inviteEmail}
                        onChange={(event) => setInviteEmail(event.target.value)}
                      >
                        <option value="">Choose a student</option>
                        {users
                          .filter((profile) =>
                            profile.id !== user.id &&
                            !members.some((member) => member.user_id === profile.id)
                          )
                          .map((profile) => (
                            <option key={profile.id} value={profile.email}>
                              {profile.name} ({profile.email})
                            </option>
                          ))}
                      </select>
                    </label>
                    <button type="submit" className="btn btn-ghost sm">Invite</button>
                  </form>
                )}

                <div className="group-posts">
                  <h4>Posts</h4>
                  {loadingGroup ? (
                    <p className="chat-note">Loading posts…</p>
                  ) : posts.length ? posts.map((post) => {
                    const author = users.find((profile) => profile.id === post.author_id);
                    return (
                      <article className="group-post" key={post.id}>
                        <p>{post.text}</p>
                        <small>
                          {author?.name || 'Student'} · {new Date(post.created_at).toLocaleString()}
                        </small>
                        {(post.author_id === user.id || isManager) && (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => handleDeletePost(post.id)}
                          >
                            Delete
                          </button>
                        )}
                      </article>
                    );
                  }) : <p className="chat-note">No posts yet. Start the conversation.</p>}
                </div>

                <form className="group-post-form" onSubmit={handlePost}>
                  <label>
                    Write a post
                    <textarea
                      required
                      maxLength={2000}
                      rows={3}
                      value={postText}
                      onChange={(event) => setPostText(event.target.value)}
                    />
                  </label>
                  <button type="submit" className="btn btn-accent">Post</button>
                </form>
              </>
            ) : (
              <p className="chat-note">Choose an invitation or create a private group.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
