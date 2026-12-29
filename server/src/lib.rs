pub mod admin;
pub mod auth;
pub mod crypto;
pub mod db;
pub mod engine;
pub mod models;
pub mod network;
pub mod passkey;
pub mod push;
pub mod speedtest;
pub mod storage;
pub mod sub_server;
pub mod tenant;
pub mod uri_parser;
pub mod web_server;
pub mod yaml_codec;

use crate::models::ProxyNode;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

fn node_matches_keys(node: &ProxyNode, target_keys: &HashSet<&str>) -> bool {
    target_keys.contains(node.id.as_str()) || target_keys.contains(node.name.as_str())
}

pub async fn convert_nodes_domains_with_resolver<F, Fut>(
    nodes: &[ProxyNode],
    node_ids: &[String],
    chosen_ip: Option<&str>,
    resolver: F,
) -> Result<Option<Vec<ProxyNode>>, String>
where
    F: Fn(String) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = Result<Vec<String>, String>> + Send + 'static,
{
    let explicit_ip = chosen_ip
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            s.strip_prefix('[')
                .and_then(|rest| rest.strip_suffix(']'))
                .unwrap_or(s)
                .trim()
                .to_string()
        });

    if let Some(ref ip_str) = explicit_ip {
        let parsed = ip_str
            .parse::<std::net::IpAddr>()
            .map_err(|_| format!("无效的 IP 地址: {ip_str}"))?;
        if network::is_rejected_resolved_ip(&parsed) {
            return Err(format!("已拦截 Fake-IP 或保留地址: {ip_str}"));
        }
    }

    let target_keys: HashSet<&str> = node_ids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    let select_all_domains = target_keys.is_empty();
    let is_target_node = |n: &ProxyNode| -> bool {
        if select_all_domains {
            !network::is_ip_literal(&n.server)
        } else {
            node_matches_keys(n, &target_keys)
        }
    };

    if select_all_domains && !nodes.iter().any(|n| is_target_node(n)) {
        return Ok(None);
    }

    let resolved_map: HashMap<String, String> = if let Some(ip_str) = explicit_ip {
        nodes
            .iter()
            .filter(|n| is_target_node(n))
            .map(|n| (n.id.clone(), ip_str.clone()))
            .collect()
    } else {
        let resolvable_domain = |n: &ProxyNode| -> Option<String> {
            if !network::is_ip_literal(&n.server) {
                let s = n.server.trim();
                if s.is_empty() {
                    None
                } else {
                    Some(s.to_string())
                }
            } else if !select_all_domains {
                n.original_domain
                    .as_deref()
                    .map(str::trim)
                    .filter(|d| !d.is_empty() && !network::is_ip_literal(d))
                    .map(|d| d.to_string())
            } else {
                None
            }
        };

        let unique_domains: HashSet<String> = nodes
            .iter()
            .filter(|n| is_target_node(n))
            .filter_map(resolvable_domain)
            .collect();

        let resolver = Arc::new(resolver);
        let sem = Arc::new(Semaphore::new(12));
        let mut set = JoinSet::new();
        for dom in unique_domains {
            let sem_c = sem.clone();
            let resolver_c = resolver.clone();
            set.spawn(async move {
                let _permit = sem_c.acquire_owned().await.ok();
                let ip = resolver_c(dom.clone()).await.ok().and_then(|v| {
                    v.into_iter().find_map(|cand| {
                        let clean = cand
                            .trim()
                            .strip_prefix('[')
                            .and_then(|r| r.strip_suffix(']'))
                            .unwrap_or(cand.trim())
                            .trim();
                        let parsed = clean.parse::<std::net::IpAddr>().ok()?;
                        if network::is_rejected_resolved_ip(&parsed) {
                            None
                        } else {
                            Some(parsed.to_string())
                        }
                    })
                });
                (dom, ip)
            });
        }

        let mut domain_to_ip: HashMap<String, String> = HashMap::new();
        while let Some(res) = set.join_next().await {
            if let Ok((dom, Some(ip))) = res {
                domain_to_ip.insert(dom, ip);
            }
        }

        let mut by_node_id = HashMap::new();
        for node in nodes {
            if is_target_node(node) {
                if let Some(dom) = resolvable_domain(node) {
                    if let Some(ip) = domain_to_ip.get(&dom) {
                        by_node_id.insert(node.id.clone(), ip.clone());
                    }
                }
            }
        }
        by_node_id
    };

    if resolved_map.is_empty() {
        return Err("未能将选中节点域名解析为有效真实 IP".to_string());
    }

    let next_nodes: Vec<ProxyNode> = nodes
        .iter()
        .map(|node| {
            if let Some(ip) = resolved_map.get(&node.id) {
                engine::replace_node_server_with_ip(node, ip)
            } else {
                node.clone()
            }
        })
        .collect();

    Ok(Some(next_nodes))
}

pub fn restore_nodes_domain_in_slice(
    nodes: &[ProxyNode],
    node_ids: &[String],
) -> Result<Option<Vec<ProxyNode>>, String> {
    let target_keys: HashSet<&str> = node_ids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    let restore_all = target_keys.is_empty();
    let mut restored_count = 0usize;

    let next_nodes: Vec<ProxyNode> = nodes
        .iter()
        .map(|node| {
            let should_try = if restore_all {
                network::is_ip_literal(&node.server)
            } else {
                node_matches_keys(node, &target_keys)
            };
            if should_try {
                if let Some(restored) = engine::restore_node_domain(node) {
                    restored_count += 1;
                    return restored;
                }
            }
            node.clone()
        })
        .collect();

    if restored_count == 0 {
        return if restore_all {
            Ok(None)
        } else {
            Err("未找到可恢复原域名的节点".to_string())
        };
    }

    Ok(Some(next_nodes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::NodeSource;

    #[tokio::test]
    async fn test_domain_conversion_and_restore_helpers() {
        let raw_nodes = r#"proxies:
  - name: "Dead-First"
    type: trojan
    server: dead.invalid
    port: 443
    password: p1
  - name: "VLESS-WS"
    type: vless
    server: ws.example.com
    port: 443
    uuid: 11111111-2222-3333-4444-555555555555
    tls: true
    network: ws
    ws-opts:
      path: /ws
"#;
        let nodes = engine::parse_nodes_from_yaml(raw_nodes, NodeSource::Custom, None).unwrap();
        let converted = convert_nodes_domains_with_resolver(
            &nodes,
            &[],
            None,
            |dom| async move {
                match dom.as_str() {
                    "dead.invalid" => Err("NXDOMAIN".to_string()),
                    "ws.example.com" => Ok(vec!["203.0.113.10".to_string()]),
                    _ => Err("unexpected".to_string()),
                }
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(converted[0].server, "dead.invalid");
        assert_eq!(converted[1].server, "203.0.113.10");
        assert_eq!(converted[1].original_domain.as_deref(), Some("ws.example.com"));

        let restored = restore_nodes_domain_in_slice(&converted, &[])
            .unwrap()
            .unwrap();
        assert_eq!(restored[1].server, "ws.example.com");
        assert!(restored[1].original_domain.is_none());
    }
}
