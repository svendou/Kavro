use serde::Deserialize;

use crate::{ssh::docker_id, Reply};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunOptions {
    name: String,
    restart: String,
    ports: Vec<String>,
    mounts: Vec<String>,
    env: Vec<String>,
    args: Vec<String>,
}

pub fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

pub fn run_command(image: &str, options: RunOptions) -> Reply<String> {
    let image = docker_id(image)?;
    if !matches!(
        options.restart.as_str(),
        "no" | "on-failure" | "always" | "unless-stopped"
    ) {
        return Err("无效的重启策略".into());
    }
    let mut arguments = vec!["--restart=".to_owned() + &options.restart];
    if !options.name.is_empty() {
        arguments.push("--name=".to_owned() + &options.name);
    }
    for (flag, values) in [
        ("--publish=", options.ports),
        ("--volume=", options.mounts),
        ("--env=", options.env),
    ] {
        arguments.extend(values.into_iter().map(|value| flag.to_owned() + &value));
    }
    arguments.push(image.to_owned());
    arguments.extend(options.args);
    if arguments.len() > 160
        || arguments.iter().any(|arg| arg.contains('\0'))
        || arguments.iter().map(String::len).sum::<usize>() > 32 * 1024
    {
        return Err("容器启动参数过长或包含无效字符".into());
    }
    Ok("docker run -d ".to_owned()
        + &arguments
            .iter()
            .map(|arg| quote(arg))
            .collect::<Vec<_>>()
            .join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_quotes_values_and_places_user_args_after_image() {
        let options = RunOptions {
            name: "kavro-test".into(),
            restart: "no".into(),
            ports: vec!["8080:80".into()],
            mounts: vec![],
            env: vec!["VALUE=O'Reilly; $(echo hi)".into()],
            args: vec!["--serve".into()],
        };
        let command = run_command("ab1234567890", options).unwrap();
        assert!(command.contains("'--env=VALUE=O'\\''Reilly; $(echo hi)'"));
        assert!(command.ends_with("'ab1234567890' '--serve'"));
    }
}
