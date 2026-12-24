model "DAQiFi Live"

persona Visitor
persona Experimenter

context Board
context Recording

storyline "Try it without a board" {
  slice "Start Demo" {
    ui Start Page @Visitor
    command Start Demo note "slices/start-demo.md"
    event Demo Board Connected @Board {
      source assigned
      firmware assigned
      "available inputs" assigned
    }
  }

  slice "Show Board" {
    view Board Summary from "Demo Board Connected" note "slices/show-board.md" {
      source
      firmware
    }
    ui Board Header @Visitor
  }
}

storyline "Record a signal" after "Try it without a board" {
  slice "Connect Board" {
    ui Start Page @Experimenter
    command Connect Board note "slices/connect-board.md" {
      port
      "may stop a stream"
    }
    oneof {
      event Board Connected @Board {
        source assigned
        firmware assigned
        calibration assigned
        "available inputs" assigned
        "settings found" assigned
      }
      event Connection Refused @Board {
        reason assigned
      }
    }
  }

  slice "Show Connection Help" {
    view Connection Help from "Connection Refused" note "slices/show-connection-help.md" {
      reason
      "next step" derived
    }
    ui Help Message @Experimenter
  }

  slice "Board Summary with a real board" {
    view Board Summary again from "Board Connected"
    ui Board Header @Experimenter
  }

  slice "Show Available Inputs" {
    view Available Inputs from "Demo Board Connected", "Board Connected" note "slices/show-available-inputs.md" {
      "available inputs"
      "why not" derived
    }
    ui Input Picker @Experimenter
  }

  slice "Choose Inputs" {
    ui Input Picker @Experimenter
    command Choose Inputs note "slices/choose-inputs.md" {
      "analog inputs"
      "digital lines"
    }
    event Inputs Chosen @Board {
      "analog inputs"
      "digital lines"
      "highest rate" assigned
      "highest rate with monitoring" assigned
    }
  }

  slice "Show Rate Choices" {
    view Rate Choices from "Inputs Chosen" note "slices/show-rate-choices.md" {
      "analog inputs"
      "digital lines"
      "highest rate"
      "highest rate with monitoring"
    }
    ui Rate Picker @Experimenter
  }

  slice "Start Recording" {
    ui Start Button @Experimenter
    command Start Recording note "slices/start-recording.md" {
      "analog inputs"
      "digital lines"
      "requested rate"
    }
    event Recording Started @Recording {
      "analog inputs"
      "digital lines"
      "requested rate"
      "monitoring paused" assigned
    }
  }

  slice "Show Recording Settings" {
    view Recording Settings from "Recording Started" note "slices/show-recording-settings.md" {
      "analog inputs"
      "digital lines"
      "requested rate"
      "monitoring paused"
    }
    ui Control Bar @Experimenter
  }

  slice "Receive Samples" {
    translation Board Stream
    command Store Samples note "slices/receive-samples.md" {
      "time stamps"
      codes
      levels
    }
    event Samples Stored @Recording {
      "time stamps"
      codes
      levels
      missing assigned
      damaged assigned
      incomplete assigned
    }
  }

  slice "Show Live Signals" {
    view Live Signals from "Samples Stored" note "slices/show-live-signals.md" {
      "time stamps"
      volts derived
      levels
    }
    ui Strip Chart @Experimenter
  }

  slice "Show Recording Health" {
    view Recording Health from "Samples Stored" note "slices/show-recording-health.md" {
      "measured rate"? derived
      missing
      damaged
      incomplete
      "time left" derived
    }
    ui Status Bar @Experimenter
  }

  slice "Stop Recording" {
    ui Stop Button @Experimenter
    command Stop Recording note "slices/stop-recording.md"
    event Recording Stopped @Recording {
      reason assigned
      "samples kept" assigned
      "measured rate"? assigned
      missing assigned
      damaged assigned
      incomplete assigned
      "dropped by the board"? assigned
      "arrived too late" assigned
    }
  }

  slice "Show Recording" {
    view Recording Summary from "Recording Stopped" note "slices/show-recording.md" {
      reason
      "samples kept"
      "measured rate"?
      missing
      damaged
      incomplete
      "dropped by the board"?
      "arrived too late"
      saved derived
    }
    ui Recording Review @Experimenter
  }

  slice "Save Recording" {
    ui Save Button @Experimenter
    command Save Recording note "slices/save-recording.md" {
      file
    }
    event Recording Saved @Recording {
      file
    }
  }

  slice "Recording Summary after saving" {
    view Recording Summary again from "Recording Saved"
    ui Recording Review @Experimenter
  }

  slice "Release Board" {
    ui Disconnect Button @Experimenter
    command Release Board note "slices/release-board.md"
    event Board Released @Board {
      "settings restored" assigned
    }
  }

  slice "Board Summary after release" {
    view Board Summary again from "Board Released"
    ui Start Page @Experimenter
  }
}

storyline "Keep a recording when the board goes away" after "Record a signal" {
  slice "Close Lost Connection" {
    translation USB Connection
    command Close Lost Connection note "slices/close-lost-connection.md" {
      cause
    }
    event Connection Lost @Board {
      cause
      "samples kept"? assigned
      "measured rate"? assigned
      missing? assigned
      damaged? assigned
      incomplete? assigned
    }
  }

  slice "Board and Recording after a lost connection" {
    view Board Summary again from "Connection Lost"
    view Recording Summary again from "Connection Lost"
    ui Recording Review @Experimenter
  }
}

storyline "Stop when memory is full" after "Record a signal" {
  slice "Watch Memory" {
    view Full Recording from "Samples Stored" note "slices/stop-full-recording.md" {
      "memory left" derived
    }
  }

  slice "Stop Full Recording" {
    processor Memory Guard from "Full Recording"
    command Stop Full Recording note "slices/stop-full-recording.md"
    event Recording Stopped @Recording
  }

  slice "Recording Summary after a full recording" {
    view Recording Summary again from "Recording Stopped"
    ui Recording Review @Experimenter
  }
}

storyline "Look at a saved recording again" after "Try it without a board" {
  slice "Open Recording File" {
    ui Start Page @Visitor
    command Open Recording File note "slices/open-recording-file.md" {
      file
    }
    oneof {
      event Recording File Opened @Recording {
        file
        source assigned
        "analog inputs" assigned
        "digital lines" assigned
        "samples kept" assigned
        gaps assigned
      }
      event Recording File Refused @Recording {
        file
        reason assigned
        row? assigned
      }
    }
  }

  slice "Show Opened File" {
    view Opened File from "Recording File Opened", "Recording File Refused" note "slices/show-opened-file.md" {
      file
      source?
      "samples kept"?
      gaps?
      reason?
      row?
    }
    ui File Review @Visitor
  }
}

storyline "Show what a sensor measures" after "Record a signal" {
  slice "Describe Input" {
    ui Input Picker @Experimenter
    command Describe Input note "slices/describe-input.md" {
      input
      name
      unit?
      factor?
      offset?
    }
    event Input Described @Recording {
      input
      name
      unit?
      factor?
      offset?
    }
  }

  slice "Show Described Signals" {
    view Described Signals from "Samples Stored", "Input Described" note "slices/show-described-signals.md" {
      input
      name
      volts derived
      "value in the unit"? derived
      unit?
    }
    ui Strip Chart @Experimenter
  }
}

storyline "Save only a part" after "Record a signal" {
  slice "Save Part" {
    ui Save Button @Experimenter
    command Save Part note "slices/save-part.md" {
      file
      "first time"
      "last time"
    }
    event Part Saved @Recording {
      file
      "first time"
      "last time"
      "samples in the file" assigned
      "missing in the part" assigned
    }
  }

  slice "Show Saved Part" {
    view Saved Part from "Part Saved" note "slices/show-saved-part.md" {
      file
      "first time"
      "last time"
      "samples in the file"
      "missing in the part"
    }
    ui Recording Review @Experimenter
  }
}
