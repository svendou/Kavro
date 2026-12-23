pub fn deletion_lanes(count: usize, recursive: bool) -> (usize, usize) {
    let outer = count.clamp(1, if recursive { 4 } else { 16 });
    (outer, 16 / outer)
}

pub fn transfer_lanes(upload: bool, sizes: impl Iterator<Item = Option<u64>>) -> usize {
    if !upload {
        return 4;
    }
    let mut small = 0;
    let mut large = 0;
    for size in sizes {
        if size.is_some_and(|n| n < 512 * 1024) {
            small += 1;
        } else {
            large += 1;
        }
    }
    match (small, large) {
        (12.., 0) => 12,
        (6.., 0..=2) => 8,
        _ => 4,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cap_nested_deletes() {
        for count in 1..100 {
            for recursive in [false, true] {
                let (outer, inner) = deletion_lanes(count, recursive);
                assert!(outer * inner <= 16 && inner > 0);
            }
        }
    }
    #[test]
    fn mixed_loads() {
        assert_eq!(transfer_lanes(true, [Some(1); 24].into_iter()), 12);
        assert_eq!(transfer_lanes(false, [Some(1); 24].into_iter()), 4);
        assert_eq!(transfer_lanes(true, [None; 24].into_iter()), 4);
        assert_eq!(
            transfer_lanes(true, [Some(1); 10].into_iter().chain([None])),
            8
        );
    }
}
