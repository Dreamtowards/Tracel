//! Local-first calendar persistence, Windows DPAPI secret storage,
//! OAuth 2.0 PKCE authentication, and bidirectional provider sync.

pub mod google;
pub mod model;
pub mod oauth;
pub mod provider;
pub mod secrets;
pub mod store;
pub mod sync;
