# Applied after the user's Bash startup scripts.
if [[ -z ${NO_COLOR:-} ]]; then
  for kavro_tool in ls grep diff; do
    if [[ $(type -t "$kavro_tool") == file ]] && command "$kavro_tool" --color=auto --version >/dev/null 2>&1; then
      alias "$kavro_tool=$kavro_tool --color=auto"
    fi
  done
  unset kavro_tool

  if [[ ${kavro_follow_file_colors:-} == 1 ]]; then
    # Ordinary and writable directories use ANSI blue. Keep custom command flags.
    if command ls --color=auto --version >/dev/null 2>&1; then
      export LS_COLORS='no=0:fi=0:di=34:ln=36:ex=32:ow=34:tw=34:st=34:pi=33:so=35:bd=33:cd=33:or=31:mi=31'
    elif [[ $OSTYPE == darwin* || $OSTYPE == freebsd* ]] && command ls -G -d . >/dev/null 2>&1; then
      export LSCOLORS=exgxfxdxcxDxDxBxbeexex
      if [[ $(type -t ls) == file ]]; then
        alias ls='ls -G'
      fi
    fi
  fi
fi
unset kavro_follow_file_colors

if [[ $(type -t docker) == file && -z ${NO_COLOR:-} ]]; then
  docker() {
    if [[ -t 1 && -t 2 && -z ${NO_COLOR:-} ]]; then
      case "$*" in
        "ps"|"ps -a"|"ps --all"|"images"|"images -a"|"images --all"|"image ls"|"image ls -a"|"image ls --all")
          command docker "$@" | awk -v command="$1" '
            BEGIN { reset = "\033[0m"; header = "\033[1;33m" }
            NR == 1 { print header $0 reset; next }
            {
              remainder=$0
              for (col=1; length(remainder); col++) {
                stop=match(remainder,/  +/)
                part=stop ? substr(remainder,1,RSTART-1) : remainder
                spaces=stop ? substr(remainder,RSTART,RLENGTH) : ""
                if (command == "ps") {
                  color=col==1 || col==4 ? "\033[2m" : col==2 || col==6 ? "\033[36m" : \
                    col==5 ? (part ~ /^Up/ ? "\033[32m" : "\033[33m") : col==7 ? "\033[35m" : ""
                } else {
                  color=col==1 ? "\033[36m" : col==2 ? "\033[35m" : col==5 ? "\033[32m" : "\033[2m"
                }
                printf "%s%s%s%s",color,part,(color ? reset : ""),spaces
                remainder=stop ? substr(remainder,RSTART+RLENGTH) : ""
              }
              printf "\n"
            }'
          return "${PIPESTATUS[0]}"
          ;;
        logs\ *)
          command docker "$@" 2>&1 | awk '
            BEGIN { reset="\033[0m" }
            index($0,"\033") == 0 {
              gsub(/(^|[ |])(INFO|NOTICE)([: |]|$)/, "\033[36m&" reset)
              gsub(/(^|[ |])(WARN|WARNING)([: |]|$)/, "\033[33m&" reset)
              gsub(/(^|[ |])(ERROR|FATAL|CRITICAL|PANIC)([: |]|$)/, "\033[31m&" reset)
              gsub(/" [23][0-9][0-9]([ ]|$)/, "\033[32m&" reset)
              gsub(/" 4[0-9][0-9]([ ]|$)/, "\033[33m&" reset)
              gsub(/" 5[0-9][0-9]([ ]|$)/, "\033[31m&" reset)
            }
            { print; fflush() }'
          return "${PIPESTATUS[0]}"
          ;;
      esac
    fi
    command docker "$@"
  }
fi
